//! Making installed skins smaller without changing what the game draws.
//!
//! File names and `.blk` files stay as they are. Every new file is written beside the old one, read back and compared
//! with it, and only then does the old one go to the Recycle Bin and the new one take its name. Skins keep data in the
//! alpha channel, so colour and alpha are always averaged, packed and compared apart, never multiplied.
use crate::{export, looks, skins::{self, File, Skin, Target}, textblk, user, Error, Result};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::{cmp::Ordering, collections::{HashMap, HashSet}, fs, io::{self, Cursor, Read, Seek, SeekFrom, Write}, path::{Path, PathBuf}, sync::{atomic::{AtomicU64, Ordering::Relaxed}, Arc, Mutex, MutexGuard}, time::{Duration, SystemTime}};
use texpresso::Format;

/// Larger textures are brought down to this if asked, and nothing is ever made smaller than it.
const TOP: usize = 4096;
/// An uncompressed texture wider than this needs gigabytes of memory to pack at full size.
const MOST: usize = 8192;
/// Less than this is not worth a file in the Recycle Bin.
const LEAST: u64 = 64 << 10;
/// Pictures up to this size are left alone without a second look.
const SMALL_PICTURE: u64 = 4 << 20;
/// Beside a file while it is being replaced: what will take its place, and a second name for what was there.
const NEW: &str = ".compact-new";
const OLD: &str = ".compact-old";

// ---------------------------------------------------------------- what a texture file holds

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind { Blocks(Format), Plain { bytes: usize, masks: [u32; 4] } }

#[derive(Clone, Copy, PartialEq, Debug)]
struct Head { w: usize, h: usize, levels: usize, kind: Kind }

fn sizes(w: usize, h: usize, levels: usize) -> impl Iterator<Item = (usize, usize)> {
    (0..levels).map(move |i| ((w >> i).max(1), (h >> i).max(1)))
}
fn weight(f: Format, w: usize, h: usize, levels: usize) -> usize { sizes(w, h, levels).map(|(w, h)| f.compressed_size(w, h)).sum() }
fn all_levels(w: usize, h: usize) -> usize { w.max(h).ilog2() as usize + 1 }

impl Head {
    /// Only plain two-dimensional textures in the formats skins come in. Everything else is none of our business.
    fn read(b: &[u8]) -> Option<Head> {
        if b.len() < 128 || !b.starts_with(b"DDS ") { return None }
        let n = |at: usize| u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]);
        let (h, w, levels) = (n(12) as usize, n(16) as usize, n(28).max(1) as usize);
        // Cube maps and volumes say so in the second word of capabilities.
        if !w.is_power_of_two() || !h.is_power_of_two() || w.max(h) > 16384 || levels > all_levels(w, h) || n(112) & 0x20_fe00 != 0 { return None }
        let kind = if n(80) & 4 != 0 {
            Kind::Blocks(match &b[84..88] { b"DXT1" => Format::Bc1, b"DXT3" => Format::Bc2, b"DXT5" => Format::Bc3, _ => return None })
        } else {
            let (bytes, masks) = (n(88) as usize / 8, [n(92), n(96), n(100), n(104)]);
            let lane = |m: u32| (0..bytes).find(|i| m == 0xff << (i * 8));
            let (r, g, b) = (lane(masks[0])?, lane(masks[1])?, lane(masks[2])?);
            if !matches!(n(88), 24 | 32) || r == g || g == b || r == b || (masks[3] != 0 && lane(masks[3]).is_none()) { return None }
            Kind::Plain { bytes, masks }
        };
        Some(Head { w, h, levels, kind })
    }
    /// What has to follow the header. The smaller sizes of an uncompressed texture are never used.
    fn needs(&self) -> usize {
        match self.kind { Kind::Blocks(f) => weight(f, self.w, self.h, self.levels), Kind::Plain { bytes, .. } => self.w * self.h * bytes }
    }
}

/// Whether the texels of a block that lie inside the texture are all fully solid. Strict: a value between two others counts
/// only when both are 255, because decoders round those differently.
fn solid_block(f: Format, b: &[u8], cols: usize, rows: usize) -> bool {
    let bits = u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]);
    let inside = |ok: &dyn Fn(usize) -> bool| (0..rows).all(|y| (0..cols).all(|x| ok(y * 4 + x)));
    if f == Format::Bc2 { return bits == u64::MAX || inside(&|i| bits >> (4 * i) & 15 == 15) }
    if bits == 0xffff { return true }
    let (a0, a1) = (b[0], b[1]);
    let mut codes = u8::from(a0 == 255) | u8::from(a1 == 255) << 1;
    if a0 <= a1 { codes |= 0x80; if a0 == 255 { codes |= 0b11_1100 } }
    codes != 0 && inside(&|i| codes >> (bits >> (16 + 3 * i) & 7) & 1 == 1)
}

/// Whether alpha is fully solid: in every size of a block-compressed texture, in the largest of an uncompressed one.
fn solid<R: Read + Seek>(r: &mut R, h: &Head) -> io::Result<bool> {
    let mut buf = vec![0u8; 1 << 20];
    let mut all = |r: &mut R, at: usize, mut len: usize, ok: &dyn Fn(&[u8]) -> bool| -> io::Result<bool> {
        r.seek(SeekFrom::Start(at as u64))?;
        while len > 0 {
            let n = len.min(buf.len());
            r.read_exact(&mut buf[..n])?;
            if !ok(&buf[..n]) { return Ok(false) }
            len -= n;
        }
        Ok(true)
    };
    match h.kind {
        Kind::Blocks(Format::Bc1) => Ok(false),
        Kind::Blocks(f) => {
            // From the smallest size up: a texture that uses its alpha nearly always shows it in the last few hundred bytes.
            let mut end = 128 + h.needs();
            for (w, h) in sizes(h.w, h.h, h.levels).collect::<Vec<_>>().into_iter().rev() {
                let n = f.compressed_size(w, h);
                end -= n;
                if !all(r, end, n, &|d| d.chunks_exact(16).all(|b| solid_block(f, b, w.min(4), h.min(4))))? { return Ok(false) }
            }
            Ok(true)
        }
        Kind::Plain { masks: [.., 0], .. } => Ok(true),
        Kind::Plain { bytes, masks } => { let lane = masks[3].trailing_zeros() as usize / 8; all(r, 128, h.needs(), &|d| d.chunks_exact(bytes).all(|p| p[lane] == 255)) }
    }
}

// ---------------------------------------------------------------- the new file

/// The colour half of a BC2 or BC3 block as a BC1 block that decodes to the same texels. BC1 has four colours only when the
/// first end is the larger number; the other two formats always have four, so the ends may have to change places.
fn recode(from: &[u8], to: &mut [u8]) {
    let (a, b) = (u16::from_le_bytes([from[8], from[9]]), u16::from_le_bytes([from[10], from[11]]));
    let codes = u32::from_le_bytes([from[12], from[13], from[14], from[15]]);
    let (a, b, codes) = match a.cmp(&b) {
        Ordering::Greater => (a, b, codes),
        // Ends 0 and 1 swap, and with them the two colours between: 2 and 3.
        Ordering::Less => (b, a, codes ^ 0x5555_5555),
        // One colour everywhere. In BC1 code 3 would now be a hole.
        Ordering::Equal => (a, b, 0),
    };
    to[..2].copy_from_slice(&a.to_le_bytes());
    to[2..4].copy_from_slice(&b.to_le_bytes());
    to[4..8].copy_from_slice(&codes.to_le_bytes());
}

/// A block-compressed file made of blocks that are already there, under the header of the file they come from.
fn rewrap(head: &[u8], blocks: &[u8], from: Format, lean: bool, (w, h, levels): (usize, usize, usize)) -> Vec<u8> {
    let f = if lean { Format::Bc1 } else { from };
    let mut out = head[..128].to_vec();
    for (at, v) in [(12, h), (16, w), (20, f.compressed_size(w, h)), (28, levels)] { out[at..at + 4].copy_from_slice(&(v as u32).to_le_bytes()); }
    if f == Format::Bc1 { out[84..88].copy_from_slice(b"DXT1"); out[80] &= !1; }
    if lean && from != Format::Bc1 {
        out.resize(128 + blocks.len() / 2, 0);
        out[128..].par_chunks_mut(8 * 4096).zip(blocks.par_chunks(16 * 4096)).for_each(|(to, from)| to.chunks_exact_mut(8).zip(from.chunks_exact(16)).for_each(|(t, f)| recode(f, t)));
    } else { out.extend(blocks) }
    out
}

struct Picture { w: usize, h: usize, px: Vec<u8> }

/// Plain averages in one step, every channel on its own.
fn reduced(p: &Picture, w: usize, h: usize) -> Picture {
    let (sx, sy) = (p.w / w, p.h / h);
    let mut px = vec![0u8; w * h * 4];
    px.par_chunks_mut(w * 4).enumerate().for_each(|(y, row)| {
        let mut sums = vec![0u64; w * 4];
        for line in p.px[y * sy * p.w * 4..].chunks_exact(p.w * 4).take(sy) {
            for (x, t) in line.chunks_exact(4).enumerate() { let s = &mut sums[x / sx * 4..][..4]; for c in 0..4 { s[c] += t[c] as u64 } }
        }
        let n = (sx * sy) as u64;
        for (o, s) in row.iter_mut().zip(&sums) { *o = ((s + n / 2) / n) as u8 }
    });
    Picture { w, h, px }
}

/// The largest size of a texture, averaged down by `step` in bands, so that 16384 x 16384 is never unpacked as a whole.
fn unpacked<R: Read>(r: &mut R, h: &Head, step: usize) -> io::Result<Picture> {
    let (w, band) = (h.w, h.h.min(64));
    let mut raw = vec![0; match h.kind { Kind::Blocks(f) => f.compressed_size(w, band), Kind::Plain { bytes, .. } => w * band * bytes }];
    let mut out = Picture { w: (w / step).max(1), h: (h.h / step).max(1), px: vec![] };
    out.px.reserve_exact(out.w * out.h * 4);
    for _ in 0..h.h / band {
        r.read_exact(&mut raw)?;
        let px = match h.kind {
            Kind::Blocks(f) => { let mut px = vec![0; w * band * 4]; f.decompress(&raw, w, band, &mut px); px }
            Kind::Plain { bytes, masks } => raw.par_chunks(w * bytes).flat_map_iter(|row| looks::ordered(row, bytes, masks)).collect(),
        };
        if step == 1 { out.px.extend(px) } else { out.px.extend(reduced(&Picture { w, h: band, px }, out.w, (band / step).max(1)).px) }
    }
    Ok(out)
}

// ---------------------------------------------------------------- proof

enum Proof {
    /// Every texel the same as in this file.
    Same(Vec<u8>),
    /// As close as block compression comes to this picture, in every size.
    Close(Picture),
}

/// Decibels for colour and for alpha, each on its own.
fn likeness(a: &[u8], b: &[u8]) -> (f64, f64) {
    let (c, k) = a.par_chunks(1 << 18).zip(b.par_chunks(1 << 18)).map(|(a, b)| a.chunks_exact(4).zip(b.chunks_exact(4)).fold((0u64, 0u64), |(c, k), (p, q)| {
        let d = |i: usize| (p[i] as i32 - q[i] as i32).pow(2) as u64;
        (c + d(0) + d(1) + d(2), k + d(3))
    })).reduce(|| (0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
    let db = |sum: u64, n: usize| if sum == 0 { f64::INFINITY } else { 10. * (65025. * n as f64 / sum as f64).log10() };
    (db(c, a.len() / 4 * 3), db(k, a.len() / 4))
}

/// The least that will do. Block compression does worse on small sizes, where every texel differs from the next: 16 colours
/// share one line between two ends. There, as good as it gets is good enough.
fn enough(f: Format, w: usize, h: usize, got: (f64, f64), want: &[u8]) -> bool {
    let floor = match w.max(h) { 256.. => 28., 64.. => 22., _ => 16. };
    if got.0.min(got.1) >= floor { return true }
    if w.max(h) >= 256 { return false }
    let (mut packed, mut px) = (vec![0; f.compressed_size(w, h)], vec![0; w * h * 4]);
    f.compress(want, w, h, texpresso::Params { algorithm: texpresso::Algorithm::ClusterFit, weights: texpresso::COLOUR_WEIGHTS_PERCEPTUAL, weigh_colour_by_alpha: false }, &mut packed);
    f.decompress(&packed, w, h, &mut px);
    let best = likeness(&px, want);
    got.0 >= best.0 - 1.5 && got.1 >= best.1 - 1.5
}

impl Proof {
    /// Nothing if `new` may take the place of the old file, or what is wrong with it.
    fn against(&self, new: &[u8]) -> std::result::Result<(), String> {
        let broken = || "The new file came out broken.".to_string();
        let h = Head::read(new).filter(|h| new.len() == 128 + h.needs()).ok_or_else(broken)?;
        let Kind::Blocks(f) = h.kind else { return Err(broken()) };
        let mut at = 128;
        match self {
            Proof::Same(old) => {
                let was = Head::read(old).filter(|o| (o.w, o.h, o.levels) == (h.w, h.h, h.levels)).ok_or_else(broken)?;
                let Kind::Blocks(g) = was.kind else { return Err(broken()) };
                let mut from = 128;
                for (w, h) in sizes(h.w, h.h, h.levels) {
                    let (a, b, cols, rows) = (f.compressed_size(w, h), g.compressed_size(w, h), w.min(4), h.min(4));
                    let same = new[at..at + a].par_chunks(f.block_size() * 1024).zip(old[from..from + b].par_chunks(g.block_size() * 1024)).all(|(n, o)| n.chunks_exact(f.block_size()).zip(o.chunks_exact(g.block_size())).all(|(n, o)| {
                        let (n, o) = (f.decompress_block(n), g.decompress_block(o));
                        n == o || (0..rows).all(|y| (0..cols).all(|x| n[y * 4 + x] == o[y * 4 + x]))
                    }));
                    if !same { return Err("The new file does not show exactly the same.".into()) }
                    (at, from) = (at + a, from + b);
                }
            }
            Proof::Close(want) => {
                if (h.w, h.h) != (want.w, want.h) { return Err(broken()) }
                for (w, h) in sizes(h.w, h.h, h.levels) {
                    let n = f.compressed_size(w, h);
                    let mut px = vec![0; w * h * 4];
                    f.decompress(&new[at..at + n], w, h, &mut px);
                    at += n;
                    let less = ((w, h) != (want.w, want.h)).then(|| reduced(want, w, h).px);
                    let like = less.as_ref().unwrap_or(&want.px);
                    let (colour, alpha) = likeness(&px, like);
                    if !enough(f, w, h, (colour, alpha), like) { return Err(format!("It would have lost too much detail ({colour:.0} dB in colour, {alpha:.0} dB in alpha at {w} x {h}).")) }
                }
            }
        }
        Ok(())
    }
}

/// The new contents of a texture and what to hold them against. `large`: bring it down to 4096 as well.
fn remade(path: &Path, large: bool, surface: bool) -> Result<(Vec<u8>, Proof)> {
    let changed = || Error::User("It is not the file it was. Look again.".into());
    let mut f = fs::File::open(path)?;
    let mut head = [0u8; 128];
    f.read_exact(&mut head)?;
    let h = Head::read(&head).ok_or_else(changed)?;
    let step = if large { (h.w.max(h.h) / TOP).max(1) } else { 1 };
    let Kind::Blocks(from) = h.kind else {
        if h.w.max(h.h) / step > MOST { return user("It is too large to pack.") }
        let top = unpacked(&mut f, &h, step)?;
        return Ok((export::packed(&top.px, top.w, top.h, surface, true)?, Proof::Close(top)));
    };
    drop(f);
    let data = fs::read(path)?;
    if data.len() < 128 + h.needs() { return Err(changed()) }
    let lean = solid(&mut Cursor::new(&data), &h)?;
    if step == 1 {
        if !lean { return Err(changed()) }
        return Ok((rewrap(&head, &data[128..128 + h.needs()], from, true, (h.w, h.h, h.levels)), Proof::Same(data)));
    }
    let top = unpacked(&mut Cursor::new(&data[128..]), &h, step)?;
    let skip = step.ilog2() as usize;
    if h.levels > skip {
        // It already holds the size that is wanted. Those are the better pixels, unless they are left over from an earlier
        // version of the picture, which happens.
        let at = 128 + weight(from, h.w, h.h, skip);
        let own = rewrap(&head, &data[at..128 + h.needs()], from, lean, (top.w, top.h, h.levels - skip));
        let proof = Proof::Close(top);
        if proof.against(&own).is_ok() { return Ok((own, proof)) }
        let Proof::Close(top) = proof else { unreachable!() };
        return Ok((export::packed(&top.px, top.w, top.h, surface, true)?, Proof::Close(top)));
    }
    Ok((export::packed(&top.px, top.w, top.h, surface, true)?, Proof::Close(top)))
}

// ---------------------------------------------------------------- what could be saved

#[derive(Debug, Clone, Copy, PartialEq)]
enum Why { Solid, Plain, Large }

#[derive(Debug, Clone)]
struct Job {
    name: String,
    bytes: u64,
    /// What it would weigh as it is, and brought down to 4096 as well.
    after: Option<u64>,
    small: Option<u64>,
    why: Why,
    surface: bool,
}

/// Everything that could be done to one skin.
#[derive(Debug, Default)]
struct Work {
    jobs: Vec<Job>,
    spare: Vec<File>,
    /// Bytes left behind when the app was closed in the middle.
    strays: u64,
    linked: Vec<(u64, u64)>,
}

/// How many names a file has on the disk, and a number for what they share. Replacing one of several would give the others'
/// saving away, so such files are left alone.
fn links(f: &fs::File) -> io::Result<(u64, u64)> {
    #[cfg(windows)]
    { let i = winapi_util::file::information(f)?; Ok((i.number_of_links(), i.file_index())) }
    #[cfg(unix)]
    { use std::os::unix::fs::MetadataExt; let m = f.metadata()?; Ok((m.nlink(), m.ino())) }
}

/// What the `.blk` files of a skin say about the files beside them. All names in lower case.
#[derive(Default)]
struct Names {
    /// Files a block names, with the texture they stand for.
    used: HashMap<String, String>,
    /// Names of files that are not there, without their ending.
    missing: HashSet<String>,
    /// Folders in which something is used. Nothing is touched anywhere else.
    live: HashSet<String>,
    /// Every `.blk`, as written.
    texts: String,
}

fn parent(name: &str) -> &str { name.rsplit_once('/').map_or("", |x| x.0) }
fn base(name: &str) -> &str { name.rsplit_once('/').map_or(name, |x| x.1) }
fn stem(name: &str) -> &str { let cut = name.len() - base(name).len(); base(name).rfind('.').map_or(name, |i| &name[..cut + i]) }
fn ending(name: &str) -> &str { base(name).rsplit_once('.').map_or("", |x| x.1) }

impl Names {
    fn read(dir: &Path, files: &[File]) -> Names {
        let (mut n, there) = (Names::default(), files.iter().map(|f| f.name.to_lowercase()).collect::<HashSet<_>>());
        for f in files.iter().filter(|f| ending(&f.name).eq_ignore_ascii_case("blk") && f.bytes < 4 << 20) {
            let Ok(b) = fs::read(dir.join(&f.name)) else { continue };
            let (text, at) = (String::from_utf8_lossy(&b).to_lowercase(), parent(&f.name).to_lowercase());
            for r in textblk::replacements(&text) {
                let to = r.to.replace('\\', "/");
                let to = to.trim_start_matches("./");
                let to = if at.is_empty() { to.to_string() } else { format!("{at}/{to}") };
                if there.contains(&to) { n.live.extend([at.clone(), parent(&to).to_string()]); n.used.insert(to, r.from); } else { n.missing.insert(stem(&to).to_string()); }
            }
            n.texts += &text;
        }
        n
    }
    /// Nothing says this file's name, not even a comment, and nothing that is missing could mean it.
    fn forgotten(&self, name: &str) -> bool {
        // A `.blk` in another encoding may name files in a way that cannot be compared.
        !self.texts.contains(['\u{fffd}', '\0']) && !self.used.contains_key(name) && !self.texts.contains(base(name)) && !self.missing.contains(stem(name))
    }
}

/// Files somebody made the skin from: layered pictures, and textures no `.blk` names. A picture has to look like a texture,
/// because screenshots and previews lie beside them.
fn leftover(path: &Path, name: &str, bytes: u64) -> bool {
    let texture = |w: u32, h: u32| w.is_power_of_two() && h.is_power_of_two() && w >= 256 && h >= 256;
    let head = || { let mut b = [0u8; 32]; fs::File::open(path).and_then(|mut f| f.read_exact(&mut b)).ok().map(|()| b) };
    match ending(name) {
        "psd" | "xcf" | "kra" => true,
        "dds" => head().is_some_and(|b| b.starts_with(b"DDS ")),
        "tga" => head().is_some_and(|b| texture(u16::from_le_bytes([b[12], b[13]]) as u32, u16::from_le_bytes([b[14], b[15]]) as u32)),
        "png" => bytes > SMALL_PICTURE && !["preview", "screenshot", "cover", "thumb"].iter().any(|w| name.contains(w))
            && head().is_some_and(|b| b.starts_with(b"\x89PNG") && texture(u32::from_be_bytes([b[16], b[17], b[18], b[19]]), u32::from_be_bytes([b[20], b[21], b[22], b[23]]))),
        _ => false,
    }
}

fn worth(bytes: u64, after: usize) -> Option<u64> { (after as u64 + LEAST <= bytes).then_some(after as u64) }

/// One `.dds`: what it is now and what it could be.
fn consider(path: &Path, file: &File, texture: Option<&String>) -> io::Result<std::result::Result<Option<Job>, (u64, u64)>> {
    let mut f = fs::File::open(path)?;
    let mut head = [0u8; 128];
    if file.bytes < LEAST || f.read_exact(&mut head).is_err() { return Ok(Ok(None)) }
    let (n, shared) = links(&f)?;
    if n > 1 { return Ok(Err((shared, file.bytes))) }
    let Some(h) = Head::read(&head).filter(|h| file.bytes >= 128 + h.needs() as u64) else { return Ok(Ok(None)) };
    let (long, step) = (h.w.max(h.h), (h.w.max(h.h) / TOP).max(1));
    // What nothing names may be somebody's master copy. Only what cannot change it is done to it.
    if texture.is_none() && !matches!(h.kind, Kind::Blocks(Format::Bc2 | Format::Bc3)) { return Ok(Ok(None)) }
    let lean = solid(&mut f, &h)?;
    let (sw, sh) = ((h.w / step).max(1), (h.h / step).max(1));
    let (after, small, why) = match h.kind {
        Kind::Blocks(from) => {
            let (f, skip) = (if lean { Format::Bc1 } else { from }, step.ilog2() as usize);
            let levels = if h.levels > skip { h.levels - skip } else { all_levels(sw, sh) };
            (lean.then(|| weight(f, h.w, h.h, h.levels)), (step > 1).then(|| weight(f, sw, sh, levels)), if lean { Why::Solid } else { Why::Large })
        }
        Kind::Plain { .. } => { let f = if lean { Format::Bc1 } else { Format::Bc3 }; ((long <= MOST).then(|| weight(f, h.w, h.h, all_levels(h.w, h.h))), (step > 1).then(|| weight(f, sw, sh, all_levels(sw, sh))), Why::Plain) }
    };
    let (after, small) = (after.and_then(|n| worth(file.bytes, n + 128)), small.filter(|_| texture.is_some()).and_then(|n| worth(file.bytes, n + 128)));
    if after.is_none() && small.is_none() { return Ok(Ok(None)) }
    // Colour is packed the way eyes weigh it; gloss, metal and relief count the same in every channel.
    Ok(Ok(Some(Job { name: file.name.clone(), bytes: file.bytes, after, small, why, surface: !texture.is_some_and(|t| t.ends_with("_c")) })))
}

fn work(dir: &Path, skin: &Skin) -> Work {
    let names = Names::read(dir, &skin.files);
    let mut out = Work { strays: skin.files.iter().filter(|f| f.name.ends_with(NEW) || f.name.ends_with(OLD)).map(|f| f.bytes).sum(), ..Work::default() };
    let found: Vec<_> = skin.files.par_iter().filter_map(|f| {
        let (name, path) = (f.name.to_lowercase(), dir.join(&f.name));
        if !names.live.contains(parent(&name)) || f.bytes == 0 { return None }
        let job = if ending(&name) == "dds" { consider(&path, f, names.used.get(&name)).ok()? } else { Ok(None) };
        let spare = job.is_ok() && skin.photo.as_deref() != Some(&f.name) && names.forgotten(&name) && leftover(&path, &name, f.bytes) && fs::File::open(&path).and_then(|f| links(&f)).is_ok_and(|l| l.0 == 1);
        Some((job, spare.then(|| f.clone())))
    }).collect();
    for (job, spare) in found {
        match job { Ok(j) => out.jobs.extend(j), Err(l) => out.linked.push(l) }
        out.spare.extend(spare);
    }
    out
}

// ---------------------------------------------------------------- what the app asks for

#[derive(Debug, Clone, Copy, Default, Deserialize)]
pub struct Options {
    /// Bring textures above 4096 down to it.
    #[serde(default)]
    pub large: bool,
    /// Remove the files no `.blk` names.
    #[serde(default)]
    pub spare: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Saving {
    pub id: String,
    pub name: String,
    pub signature: String,
    pub bytes: u64,
    /// Without either option, and what each of them adds.
    pub saves: u64,
    pub large: u64,
    pub spare: u64,
    /// Textures with an alpha channel that says nothing, uncompressed ones, and those above 4096.
    pub solid: usize,
    pub plain: usize,
    pub wide: usize,
    pub files: Vec<File>,
}

#[derive(Debug, Serialize)]
pub struct Plan {
    pub skins: Vec<Saving>,
    pub looked: usize,
    /// Files that share their data with others, counted once. They are left alone.
    pub linked: u64,
    pub linked_files: usize,
}

#[derive(Debug, Serialize)]
pub struct Changed { pub id: String, pub bytes: u64, pub files: usize }

#[derive(Debug, Serialize)]
pub struct Done {
    /// Smaller by this much in total, once the Recycle Bin is emptied.
    pub bytes: u64,
    pub skins: Vec<Changed>,
    /// Files that were left as they were, and why.
    pub failed: Vec<(String, String)>,
    pub stopped: bool,
}

/// Skins while looking, bytes while working.
#[derive(Debug, Serialize)]
pub struct Progress { pub done: u64, pub of: u64, pub skin: String }

pub type Bin = Box<dyn Fn(&Path) -> Result<()> + Send + Sync>;

pub struct Compact {
    /// One at a time; a second waits.
    busy: Mutex<()>,
    /// What was found in a skin, by its id and signature.
    known: Mutex<HashMap<String, Arc<Work>>>,
    done: AtomicU64,
    of: AtomicU64,
    skin: Mutex<String>,
    /// The latest job that was called off. Jobs are numbered by whoever starts them, so a late answer stops nothing newer.
    stop: AtomicU64,
    bin: Bin,
}

fn bin(p: &Path) -> Result<()> { trash::delete(p).map_err(|e| Error::User(format!("The Recycle Bin refused it: {e}"))) }
fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
fn beside(p: &Path, end: &str) -> PathBuf { let mut s = p.as_os_str().to_owned(); s.push(end); s.into() }
fn stamp(p: &Path) -> io::Result<(u64, SystemTime, u64)> { let f = fs::File::open(p)?; let m = f.metadata()?; Ok((m.len(), m.modified()?, links(&f)?.0)) }

impl Default for Compact { fn default() -> Self { Compact::with(Box::new(bin)) } }

impl Compact {
    /// `bin` is somewhere else only in tests.
    pub fn with(bin: Bin) -> Self { Compact { busy: Mutex::new(()), known: Mutex::default(), done: 0.into(), of: 0.into(), skin: Mutex::default(), stop: 0.into(), bin } }

    pub fn progress(&self) -> Progress { Progress { done: self.done.load(Relaxed), of: self.of.load(Relaxed), skin: held(&self.skin).clone() } }
    pub fn cancel(&self, job: u64) { self.stop.fetch_max(job, Relaxed); }
    fn stopped(&self, job: u64) -> bool { self.stop.load(Relaxed) >= job }
    fn begin(&self, of: u64) { self.done.store(0, Relaxed); self.of.store(of, Relaxed); held(&self.skin).clear(); }

    fn work(&self, dir: &Path, skin: &Skin) -> Arc<Work> {
        let key = format!("{}|{}", skin.id, skin.signature);
        if let Some(w) = held(&self.known).get(&key) { return w.clone() }
        let w = Arc::new(work(dir, skin));
        held(&self.known).insert(key, w.clone());
        w
    }

    /// What could be saved in these skins, or in all of them. Changes nothing.
    pub fn plan(&self, root: &Path, ids: Option<&[String]>, job: u64) -> Result<Plan> {
        let _one = held(&self.busy);
        self.begin(0);
        let skins = match ids { Some(ids) => ids.par_iter().map(|id| Ok(skins::inspect(&skins::locate(root, id)?, root))).collect::<Result<Vec<_>>>()?, None => skins::scan(root) };
        self.of.store(skins.len() as u64, Relaxed);
        let found: Vec<_> = skins.par_iter().filter(|s| s.blocked.is_none()).map(|s| {
            if self.stopped(job) { return user("Stopped.") }
            let w = self.work(&skins::locate(root, &s.id)?, s);
            self.done.fetch_add(1, Relaxed);
            Ok((s, w))
        }).collect::<Result<_>>()?;
        let shared: HashMap<u64, u64> = found.iter().flat_map(|(_, w)| w.linked.iter().copied()).collect();
        let linked_files = found.iter().map(|(_, w)| w.linked.len()).sum();
        let mut list: Vec<Saving> = found.into_iter().map(|(s, w)| {
            let (now, count) = (|j: &Job| j.after.unwrap_or(j.bytes), |why: Why| w.jobs.iter().filter(|j| j.why == why && j.after.is_some()).count());
            Saving {
                id: s.id.clone(), name: s.name.clone(), signature: s.signature.clone(), bytes: s.bytes,
                saves: w.strays + w.jobs.iter().map(|j| j.bytes - now(j)).sum::<u64>(),
                large: w.jobs.iter().filter_map(|j| j.small.map(|n| now(j).saturating_sub(n))).sum(),
                // Some of a leftover may already be saved without removing it.
                spare: w.spare.iter().map(|f| w.jobs.iter().find(|j| j.name == f.name).map_or(f.bytes, now)).sum(),
                solid: count(Why::Solid), plain: count(Why::Plain), wide: w.jobs.iter().filter(|j| j.small.is_some()).count(), files: w.spare.clone(),
            }
        }).filter(|s| s.saves + s.large + s.spare > 0).collect();
        list.sort_by(|a, b| b.saves.cmp(&a.saves).then_with(|| a.id.cmp(&b.id)));
        Ok(Plan { looked: skins.len(), skins: list, linked: shared.values().sum(), linked_files })
    }

    /// Do what was reviewed. Every skin is checked against the signature the person saw before the first file is touched.
    pub fn run(&self, root: &Path, targets: &[Target], o: Options, job: u64) -> Result<Done> {
        if targets.is_empty() { return user("Select at least one skin.") }
        let _one = held(&self.busy);
        self.begin(0);
        let mut list = Vec::new();
        for t in targets {
            let path = skins::locate(root, &t.id)?;
            let now = skins::inspect(&path, root);
            if let Some(why) = now.blocked { return user(format!("{} was not changed. {why}", now.name)) }
            if now.signature != t.signature { return user(format!("{} changed since you looked at it. Nothing was changed. Refresh and look again.", now.name)) }
            let w = self.work(&path, &now);
            list.push((path, now, w));
        }
        let goes = |w: &Work, j: &Job| !(o.spare && w.spare.iter().any(|f| f.name == j.name)) && (j.after.is_some() || o.large && j.small.is_some());
        self.of.store(list.iter().map(|(_, _, w)| w.jobs.iter().filter(|j| goes(w, j)).map(|j| j.bytes).sum::<u64>() + if o.spare { w.spare.iter().map(|f| f.bytes).sum() } else { 0 }).sum(), Relaxed);

        let mut out = Done { bytes: 0, skins: vec![], failed: vec![], stopped: false };
        for (path, skin, w) in list {
            *held(&self.skin) = skin.name.clone();
            let mut mine = Changed { id: skin.id.clone(), bytes: mend(&path, &skin.files), files: 0 };
            let todo = w.jobs.iter().filter(|j| goes(&w, j)).map(|j| (&j.name, j.bytes, Some(j))).chain(w.spare.iter().filter(|_| o.spare).map(|f| (&f.name, f.bytes, None)));
            for (name, bytes, work) in todo {
                out.stopped = self.stopped(job);
                if out.stopped { break }
                // Again for every file: a folder can become a link while this runs.
                let r = skins::locate(root, &format!("{}/{name}", skin.id)).and_then(|p| match work {
                    Some(j) => self.replace(&p, j, o.large, job),
                    None if stamp(&p)?.2 == 1 => (self.bin)(&p).map(|()| Some(bytes)),
                    None => Ok(None),
                });
                match r {
                    Ok(Some(n)) => { mine.bytes += n; mine.files += 1 }
                    Ok(None) => {}
                    Err(e) => {
                        let full = matches!(&e, Error::Io(e) if e.kind() == io::ErrorKind::StorageFull);
                        out.failed.push((format!("{}/{name}", skin.id), if full { "The disk is full. Empty the Recycle Bin and go on.".into() } else { e.to_string() }));
                        // The next file would not fit either.
                        out.stopped |= full;
                        if full { break }
                    }
                }
                self.done.fetch_add(bytes, Relaxed);
            }
            out.bytes += mine.bytes;
            if mine.bytes > 0 { out.skins.push(mine) }
            held(&self.known).remove(&format!("{}|{}", skin.id, skin.signature));
            if out.stopped { break }
        }
        out.stopped |= self.stopped(job);
        Ok(out)
    }

    /// One texture. Until the last step the old file is there under its own name; whatever goes wrong, it still is afterwards.
    fn replace(&self, path: &Path, j: &Job, large: bool, job: u64) -> Result<Option<u64>> {
        let was = stamp(path)?;
        if was.2 > 1 { return Ok(None) }
        let (new, proof) = remade(path, large && j.small.is_some(), j.surface)?;
        if new.len() as u64 + LEAST > was.0 || self.stopped(job) { return Ok(None) }
        let (fresh, old) = (beside(path, NEW), beside(path, OLD));
        let r = write(&fresh, &new, was.1).and_then(|()| proof.against(&fs::read(&fresh)?).map_err(Error::User)).and_then(|()| self.swap(path, &fresh, &old, was));
        if r.is_err() { let _ = fs::remove_file(&fresh); }
        r.map(|()| Some(was.0 - new.len() as u64))
    }

    fn swap(&self, path: &Path, fresh: &Path, old: &Path, was: (u64, SystemTime, u64)) -> Result<()> {
        if stamp(path)? != was { return user("It changed while it was being packed, so it was left alone.") }
        // A second name for the old file keeps it in reach until the new one is in its place. Not every disk can do that.
        let _ = fs::remove_file(old);
        let kept = fs::hard_link(path, old).is_ok();
        let r = (self.bin)(path).and_then(|()| patient(|| fs::rename(fresh, path)).map_err(Error::from));
        if r.is_err() && kept && !path.exists() { patient(|| fs::rename(old, path))? } else if kept { let _ = patient(|| fs::remove_file(old)); }
        r
    }
}

/// Scanners like to hold a file for a moment after it was written.
fn patient(f: impl Fn() -> io::Result<()>) -> io::Result<()> {
    for wait in [40, 120, 400, 1000] { if f().is_ok() { return Ok(()) } std::thread::sleep(Duration::from_millis(wait)); }
    f()
}

/// The date stays: the library sorts by it, and an aircraft wears its newest skin.
fn write(to: &Path, data: &[u8], date: SystemTime) -> Result<()> {
    let mut f = fs::File::create(to)?;
    f.write_all(data)?;
    f.set_modified(date)?;
    Ok(f.sync_all()?)
}

/// Put right what an earlier run could not finish because the app was closed: the old file gets its name back, or the new
/// one takes it, which by then had been compared. Returns what that frees.
fn mend(dir: &Path, files: &[File]) -> u64 {
    let mut freed = 0;
    for end in [OLD, NEW] {
        for f in files {
            let Some(name) = f.name.strip_suffix(end) else { continue };
            let (stray, home) = (dir.join(&f.name), dir.join(name));
            if home.exists() { if fs::remove_file(&stray).is_ok() { freed += f.bytes } } else { let _ = fs::rename(&stray, &home); }
        }
    }
    freed
}

#[cfg(test)]
#[path = "compact_tests.rs"]
mod tests;
