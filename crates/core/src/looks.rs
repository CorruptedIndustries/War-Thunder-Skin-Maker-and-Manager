//! Small pictures of aircraft in their skins: the reduced textures they are drawn from, and the finished pictures, kept
//! between runs because there can be hundreds.
use crate::{user, Result};
use std::{fs::File, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}};

/// More than anybody's folder of skins needs, and still under 100 MB.
const KEPT: usize = 4000;

fn answer(w: usize, h: usize, format: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 16);
    out.extend((w as u32).to_le_bytes());
    out.extend((h as u32).to_le_bytes());
    out.extend(format);
    out.extend(1u32.to_le_bytes());
    out.extend(data);
    out
}

fn shrunk(w: usize, h: usize, px: Vec<u8>, most: usize) -> Option<Vec<u8>> {
    let step = w.max(h).div_ceil(most).max(1);
    let (nw, nh) = (w / step, h / step);
    if nw == 0 || nh == 0 || px.len() < w * h * 4 { return None }
    // Plain averages with every channel on its own: alpha is not transparency in these textures.
    let mut out = Vec::with_capacity(nw * nh * 4);
    for y in 0..nh { for x in 0..nw { for c in 0..4 {
        let mut sum = 0u32;
        for dy in 0..step { for dx in 0..step { sum += px[((y * step + dy) * w + x * step + dx) * 4 + c] as u32; } }
        out.push((sum / (step * step) as u32) as u8);
    } } }
    Some(answer(nw, nh, b"RGBA", &out))
}

/// Uncompressed pixels in whatever order their masks say, as RGBA. Without an alpha mask they are solid; one mask alone is grey.
pub(crate) fn ordered(data: &[u8], bytes: usize, masks: [u32; 4]) -> Vec<u8> {
    let at = masks.map(|m| (m != 0).then(|| m.trailing_zeros() / 8).filter(|&b| m >> (b * 8) == 0xff && (b as usize) < bytes));
    let grey = at[1].is_none() && at[2].is_none();
    data.chunks_exact(bytes).flat_map(|p| {
        let c = |i: usize| at[i].map(|b| p[b as usize]);
        let r = c(0).unwrap_or(0);
        [r, if grey { r } else { c(1).unwrap_or(0) }, if grey { r } else { c(2).unwrap_or(0) }, c(3).unwrap_or(255)]
    }).collect()
}

/// A skin's texture no wider than `most`: `[u32 width][u32 height][format][u32 1]` and the pixels. A `.dds` holds its own
/// smaller sizes, so only a few hundred KB of its many MB are read.
pub fn small(path: &Path, most: usize) -> Result<Vec<u8>> {
    let most = most.max(16);
    let mut f = File::open(path)?;
    let mut head = [0u8; 148];
    if f.read(&mut head)? > 128 && head.starts_with(b"DDS ") {
        let n = |at: usize| u32::from_le_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]) as usize;
        let (mut h, mut w, levels) = (n(12), n(16), n(28).max(1));
        let (format, mut at) = match (&head[84..88], n(128)) { (b"DX10", 71 | 72) => (*b"DXT1", 148), (b"DX10", 74 | 75) => (*b"DXT3", 148), (b"DX10", 77 | 78) => (*b"DXT5", 148), (b"DX10", 98 | 99) => (*b"BC7 ", 148), (b"RXGB", _) => (*b"DXT5", 128), (c, _) => ([c[0], c[1], c[2], c[3]], 128) };
        if matches!(&format, b"DXT1" | b"DXT3" | b"DXT5" | b"BC7 ") && (1..=16384).contains(&w) && (1..=16384).contains(&h) {
            let block = if &format == b"DXT1" { 8 } else { 16 };
            let bytes = |w: usize, h: usize| w.div_ceil(4) * h.div_ceil(4) * block;
            for _ in 1..levels { if w.max(h) <= most { break } at += bytes(w, h); (w, h) = ((w / 2).max(1), (h / 2).max(1)); }
            let mut data = vec![0; bytes(w, h)];
            f.seek(SeekFrom::Start(at as u64))?;
            f.read_exact(&mut data)?;
            let known = match &format { b"DXT1" => Some(texpresso::Format::Bc1), b"DXT3" => Some(texpresso::Format::Bc2), b"DXT5" => Some(texpresso::Format::Bc3), _ => None };
            if let (true, Some(k)) = (w.max(h) > most, known) {
                let mut px = vec![0; w * h * 4];
                k.decompress(&data, w, h, &mut px);
                if let Some(out) = shrunk(w, h, px, most) { return Ok(out) }
            }
            return Ok(answer(w, h, &format, &data));
        }
        let (bytes, masks) = (n(88) / 8, [n(92) as u32, n(96) as u32, n(100) as u32, n(104) as u32]);
        if n(80) & 4 == 0 && matches!(bytes, 1 | 3 | 4) && masks[0] != 0 && (1..=16384).contains(&w) && (1..=16384).contains(&h) {
            for _ in 1..levels { if w.max(h) <= most { break } at += w * h * bytes; (w, h) = ((w / 2).max(1), (h / 2).max(1)); }
            let mut data = vec![0; w * h * bytes];
            f.seek(SeekFrom::Start(at as u64))?;
            f.read_exact(&mut data)?;
            let px = ordered(&data, bytes, masks);
            return shrunk(w, h, px, most).map_or_else(|| user("That texture is empty."), Ok);
        }
    }
    let mut r = image::ImageReader::open(path)?.with_guessed_format()?;
    if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("tga")) { r.set_format(image::ImageFormat::Tga); }
    let px = r.decode()?.to_rgba8();
    let (w, h) = (px.width() as usize, px.height() as usize);
    shrunk(w, h, px.into_raw(), most).map_or_else(|| user("That texture is empty."), Ok)
}

fn place(data: &Path, key: &str) -> Result<PathBuf> {
    if key.is_empty() || key.len() > 160 || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)) || key.contains("..") { return user("That is not a picture's name.") }
    Ok(data.join("looks").join(format!("{key}.webp")))
}

pub fn load(data: &Path, key: &str) -> Result<Vec<u8>> { Ok(std::fs::read(place(data, key)?)?) }

pub fn save(data: &Path, key: &str, picture: &[u8]) -> Result<()> {
    let p = place(data, key)?;
    if !picture.starts_with(b"RIFF") && !picture.starts_with(b"\x89PNG") || picture.len() > 1 << 20 { return user("That is not a picture.") }
    let dir = p.parent().expect("has one");
    std::fs::create_dir_all(dir)?;
    std::fs::write(&p, picture)?;
    // Pictures of skins that changed or went are never asked for again; the oldest make room.
    let mut all: Vec<_> = std::fs::read_dir(dir)?.flatten().filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
    if all.len() > KEPT {
        all.sort();
        for (_, old) in all.iter().take(all.len() - KEPT * 9 / 10) { let _ = std::fs::remove_file(old); }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn takes_the_smaller_size_that_is_already_there() {
        let dir = tempfile::tempdir().unwrap();
        let (mut dds, sizes) = (vec![0u8; 128], [(64usize, 64usize), (32, 32), (16, 16), (8, 8)]);
        dds[..4].copy_from_slice(b"DDS ");
        for (at, v) in [(12, 64u32), (16, 64), (28, 4)] { dds[at..at + 4].copy_from_slice(&v.to_le_bytes()); }
        dds[84..88].copy_from_slice(b"DXT5");
        for (i, (w, h)) in sizes.iter().enumerate() { dds.extend(vec![i as u8 + 1; w * h]); }
        let p = dir.path().join("a_c.dds");
        std::fs::write(&p, &dds).unwrap();
        let s = small(&p, 16).unwrap();
        assert_eq!((&s[..4], &s[8..12], s.len(), s[16]), (&16u32.to_le_bytes()[..], &b"DXT5"[..], 16 + 256, 3));
        // Without smaller sizes it is made, one channel at a time.
        dds[28] = 1;
        std::fs::write(&p, &dds[..128 + 4096]).unwrap();
        let s = small(&p, 32).unwrap();
        assert_eq!((&s[..4], &s[8..12], s.len()), (&32u32.to_le_bytes()[..], &b"RGBA"[..], 16 + 32 * 32 * 4));
    }
    #[test]
    fn uncompressed_in_any_order() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("b_c.dds");
        let write = |bits: u32, masks: [u32; 4], px: &[u8]| {
            let mut d = vec![0u8; 128];
            d[..4].copy_from_slice(b"DDS ");
            for (at, v) in [(12, 1u32), (16, 2), (80, 0x41), (88, bits), (92, masks[0]), (96, masks[1]), (100, masks[2]), (104, masks[3])] { d[at..at + 4].copy_from_slice(&v.to_le_bytes()); }
            d.extend(px);
            // Anything after the pixels is none of its business.
            d.extend([9; 40]);
            std::fs::write(&p, d).unwrap();
            small(&p, 4096).unwrap()[16..].to_vec()
        };
        assert_eq!(write(32, [0xff, 0xff00, 0xff0000, 0xff000000], &[1, 2, 3, 4, 5, 6, 7, 8]), [1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(write(32, [0xff0000, 0xff00, 0xff, 0xff000000], &[1, 2, 3, 4, 5, 6, 7, 8]), [3, 2, 1, 4, 7, 6, 5, 8]);
        assert_eq!(write(24, [0xff0000, 0xff00, 0xff, 0], &[1, 2, 3, 5, 6, 7]), [3, 2, 1, 255, 7, 6, 5, 255]);
        assert_eq!(write(8, [0xff, 0, 0, 0], &[7, 9]), [7, 7, 7, 255, 9, 9, 9, 255]);
    }
    #[test]
    fn keeps_pictures_inside_its_folder() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "0a1b-f_4ej-1", b"RIFFxxxx").unwrap();
        assert_eq!(load(dir.path(), "0a1b-f_4ej-1").unwrap(), b"RIFFxxxx");
        for bad in ["", "../x", "a/b", "a\\b", "c:x"] { assert!(save(dir.path(), bad, b"RIFF").is_err(), "{bad}"); }
        assert!(save(dir.path(), "ok", b"<html>").is_err());
    }
}
