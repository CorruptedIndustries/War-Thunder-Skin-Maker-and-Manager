//! Writing a finished skin: block-compressed DDS with a full mip chain, and the `.blk`.
use crate::{textblk::{self, Replace}, user, Result};
use rayon::prelude::*;
use std::path::{Path, PathBuf};

/// Halve an RGBA image. Alpha is averaged on its own, never multiplied into colour: the game stores data in it.
fn halve(src: &[u8], w: usize, h: usize) -> (Vec<u8>, usize, usize) {
    let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
    let mut out = vec![0u8; nw * nh * 4];
    out.par_chunks_mut(nw * 4).enumerate().for_each(|(y, row)| {
        let (y0, y1) = ((y * 2).min(h - 1), (y * 2 + 1).min(h - 1));
        for x in 0..nw {
            let (x0, x1) = ((x * 2).min(w - 1), (x * 2 + 1).min(w - 1));
            for c in 0..4 {
                let s = [(x0, y0), (x1, y0), (x0, y1), (x1, y1)].iter().map(|&(a, b)| src[(b * w + a) * 4 + c] as u32).sum::<u32>();
                row[x * 4 + c] = ((s + 2) / 4) as u8;
            }
        }
    });
    (out, nw, nh)
}

/// `surface` textures hold gloss, metal and relief: each channel counts the same, instead of the way eyes weigh colour.
/// BC1 when the image is opaque (what the game itself uses, half the size), BC3 when alpha carries something.
pub fn dds(rgba: &[u8], w: usize, h: usize, surface: bool) -> Result<Vec<u8>> { packed(rgba, w, h, surface, false) }

/// `careful` takes the better encoder for the largest size as well: for files that take the place of somebody's own.
pub fn packed(rgba: &[u8], w: usize, h: usize, surface: bool, careful: bool) -> Result<Vec<u8>> {
    if w == 0 || h == 0 || rgba.len() != w * h * 4 || !w.is_power_of_two() || !h.is_power_of_two() {
        return user("The texture has an unexpected size.");
    }
    let opaque = rgba.par_chunks(4).all(|p| p[3] == 255);
    let (format, code, block) = if opaque { (texpresso::Format::Bc1, b"DXT1", 8) } else { (texpresso::Format::Bc3, b"DXT5", 16) };
    let levels = w.max(h).ilog2() + 1;
    let mut out = head(code, w, h, levels, w.div_ceil(4) * h.div_ceil(4) * block);
    // Cluster fit is the better encoder but slow; range fit on the top level keeps a 4K export to seconds.
    let (mut img, mut w, mut h) = (rgba, w, h);
    let mut own: Vec<u8>;
    loop {
        let algorithm = if w * h > 1 << 22 && !careful { texpresso::Algorithm::RangeFit } else { texpresso::Algorithm::ClusterFit };
        let params = texpresso::Params { algorithm, weights: if surface { texpresso::COLOUR_WEIGHTS_UNIFORM } else { texpresso::COLOUR_WEIGHTS_PERCEPTUAL }, weigh_colour_by_alpha: false };
        let at = out.len();
        out.resize(at + format.compressed_size(w, h), 0);
        format.compress(img, w, h, params, &mut out[at..]);
        if w == 1 && h == 1 { break }
        let (n, nw, nh) = halve(img, w, h);
        own = n;
        (img, w, h) = (&own, nw, nh);
    }
    Ok(out)
}

fn plain(texture: &str) -> bool { !texture.is_empty() && texture.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') }

/// The head of a `.dds` of blocks.
fn head(code: &[u8; 4], w: usize, h: usize, levels: u32, top: usize) -> Vec<u8> {
    let mut out = vec![0u8; 128];
    for (at, v) in [(4, 124u32), (8, 0xA1007), (12, h as u32), (16, w as u32), (20, top as u32), (28, levels), (76, 32), (80, 4), (108, 0x40_1008)] { out[at..at + 4].copy_from_slice(&v.to_le_bytes()); }
    out[..4].copy_from_slice(b"DDS ");
    out[84..88].copy_from_slice(code);
    out
}

/// A texture of the game as a file of its own, block for block.
fn wrapped(chain: &[u8]) -> Result<Vec<u8>> {
    let n = |at: usize| chain.get(at..at + 4).map(|b| u32::from_le_bytes(b.try_into().expect("four")) as usize).unwrap_or(0);
    let (w, h, levels) = (n(0), n(4), n(12).max(1));
    let Some(code) = chain.get(8..12).and_then(|c| <&[u8; 4]>::try_from(c).ok()) else { return user("That texture is empty.") };
    if code == b"RGBA" { return dds(chain.get(16..16 + w * h * 4).unwrap_or_default(), w, h, false) }
    if !matches!(code, b"DXT1" | b"DXT5") { return user("This camouflage is stored in a way a skin cannot hold.") }
    let size = |l: usize| (w >> l).max(1).div_ceil(4) * (h >> l).max(1).div_ceil(4) * if code == b"DXT1" { 8 } else { 16 };
    let Some(blocks) = chain.get(16..16 + (0..levels).map(size).sum::<usize>()) else { return user("That texture is empty.") };
    let mut out = head(code, w, h, levels as u32, size(0));
    out.extend(blocks);
    Ok(out)
}

/// Folder and file names the game and WT Live both accept.
pub fn folder_name(title: &str) -> Result<String> {
    let s: String = title.trim().chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect();
    let s = s.split('_').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("_");
    if s.is_empty() || s.len() > 80 { return user("Give the skin a name with letters or numbers, up to 80 characters.") }
    Ok(s)
}

fn copy_all(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir(to)?;
    for e in std::fs::read_dir(from)? {
        let (e, kind) = { let e = e?; let k = e.file_type()?; (e, k) };
        if kind.is_dir() { copy_all(&e.path(), &to.join(e.file_name()))? } else if kind.is_file() { std::fs::copy(e.path(), to.join(e.file_name()))?; }
    }
    Ok(())
}

/// Place a finished skin folder in the game's skins: copied beside the destination, then swapped by rename. An earlier
/// version stays until the new one is in place. The caller decides whether replacing it is allowed.
pub fn put(from: &Path, root: &Path, name: &str) -> Result<()> {
    std::fs::create_dir_all(root)?;
    let dest = root.join(name);
    let (fresh, old) = (root.join(format!(".{name}.new")), root.join(format!(".{name}.old")));
    for d in [&fresh, &old] { if d.exists() { std::fs::remove_dir_all(d)? } }
    if let Err(e) = copy_all(from, &fresh) {
        // A full disk is the usual reason; do not leave half a skin behind.
        let _ = std::fs::remove_dir_all(&fresh);
        return Err(e);
    }
    let had = dest.exists();
    if had { std::fs::rename(&dest, &old)? }
    if let Err(e) = std::fs::rename(&fresh, &dest) {
        if had { let _ = std::fs::rename(&old, &dest); }
        return Err(e.into());
    }
    if had { std::fs::remove_dir_all(&old)? }
    Ok(())
}

/// Collects a skin outside the game folder, so the game never sees half of one.
pub struct Staging { pub dir: PathBuf, pub items: Vec<Replace> }

impl Staging {
    pub fn new(data: &Path) -> Result<Self> {
        let dir = data.join("export");
        if dir.exists() { std::fs::remove_dir_all(&dir)?; }
        std::fs::create_dir_all(&dir)?;
        Ok(Staging { dir, items: vec![] })
    }

    /// `over` lays it over the vehicle's own texture instead of in its place, which is how tanks are painted.
    pub fn add(&mut self, texture: &str, rgba: &[u8], w: usize, h: usize, surface: bool, over: bool) -> Result<usize> {
        if !plain(texture) { return user("Unexpected texture name.") }
        let file = format!("{texture}.dds");
        let d = dds(rgba, w, h, surface)?;
        std::fs::write(self.dir.join(&file), &d)?;
        let slot = if over { textblk::OVER } else { "" };
        self.items.retain(|r| r.from != texture || r.slot != slot);
        self.items.push(Replace { from: texture.into(), to: file, slot: slot.into() });
        Ok(d.len())
    }

    /// Take over a texture of another skin, unless this one has its own.
    pub fn keep(&mut self, texture: &str, file: &Path, slot: &str) -> Result<()> {
        if !plain(texture) || !matches!(slot, "" | textblk::OVER) || self.items.iter().any(|r| r.from == texture && r.slot == slot) { return Ok(()) }
        let end = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        // A tank's texture may be replaced and painted over as well: two files of one name.
        let name = ["", "_under"].iter().map(|x| format!("{texture}{x}.{end}")).find(|n| !self.items.iter().any(|r| &r.to == n)).ok_or_else(|| crate::Error::User("Unexpected texture name.".into()))?;
        std::fs::copy(file, self.dir.join(&name))?;
        self.items.push(Replace { from: texture.into(), to: name, slot: slot.into() });
        Ok(())
    }

    /// One of the game's own textures as it is, so that what shows between the paint is the same for everybody. `chain` is what `Index::chain` gives.
    pub fn pin(&mut self, texture: &str, chain: &[u8]) -> Result<()> {
        if !plain(texture) || self.items.iter().any(|r| r.from == texture && r.slot.is_empty()) { return Ok(()) }
        let name = format!("{texture}.dds");
        std::fs::write(self.dir.join(&name), wrapped(chain)?)?;
        self.items.push(Replace { from: texture.into(), to: name, slot: String::new() });
        Ok(())
    }

    /// Install as `UserSkins/<name>`. An existing folder is replaced only if this app made it.
    pub fn install(self, root: &Path, title: &str, vehicle: &str, preview: Option<&[u8]>) -> Result<String> {
        if self.items.is_empty() { return user("Nothing is painted yet.") }
        if vehicle.is_empty() || !vehicle.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') { return user("Unexpected vehicle name.") }
        let name = folder_name(title)?;
        let dest = root.join(&name);
        if dest.exists() && !dest.join("hangar.json").is_file() {
            return user(format!("A skin folder called {name} already exists and was not made here. Choose another name."));
        }
        std::fs::write(self.dir.join(format!("{vehicle}.blk")), textblk::write(&self.items))?;
        std::fs::write(self.dir.join("hangar.json"), serde_json::to_vec_pretty(&serde_json::json!({ "app": crate::NAME, "title": title.trim(), "vehicle": vehicle }))?)?;
        if let Some(p) = preview { std::fs::write(self.dir.join("preview.png"), p)?; }

        put(&self.dir, root, &name)?;
        let _ = std::fs::remove_dir_all(&self.dir);
        Ok(name)
    }
}
