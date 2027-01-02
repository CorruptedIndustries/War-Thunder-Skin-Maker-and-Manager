//! Finding and decoding the game's stock textures.
use crate::{Error, Result};
use dagor::dxp;
use rayon::prelude::*;
use std::{collections::HashMap, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}};

#[derive(Clone)]
struct Found {
    pack: PathBuf,
    tex: dxp::Texture,
}

/// Best (largest) copy of every texture, by plain name.
pub struct Index {
    best: HashMap<String, Found>,
    /// Textures stored as changes to another one.
    base: HashMap<String, String>,
    /// Largest copy that stands on its own, for paired textures whose base is not listed.
    whole: HashMap<String, Found>,
    /// The copy with the most sizes, where the largest copy has only the largest ones. For things seen from afar.
    small: HashMap<String, Found>,
}

/// `f_16a_block_10_c*?u01` and `f_16a_block_10_c$hq` are the same texture at different sizes.
pub fn plain(name: &str) -> &str {
    name.split(['*', '?', '$']).next().unwrap_or(name)
}

fn packs(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            packs(&p, out)
        } else if p.to_string_lossy().ends_with(".dxp.bin") {
            out.push(p)
        }
    }
}

fn directory(p: &Path) -> Result<Vec<dxp::Texture>> {
    let mut f = std::fs::File::open(p)?;
    let mut head = vec![0; 16];
    f.read_exact(&mut head)?;
    let n = dxp::directory_len(&head)?;
    f.take(n.saturating_sub(16) as u64).read_to_end(&mut head)?;
    Ok(dxp::directory(&head)?)
}

/// The smaller sizes of a texture that came with only its largest: seen from afar it would sparkle.
fn smaller(top: &(usize, usize, Vec<u8>), format: &[u8; 4]) -> Option<Vec<(usize, usize, Vec<u8>)>> {
    let f = match format { b"DXT1" => texpresso::Format::Bc1, b"DXT3" => texpresso::Format::Bc2, b"DXT5" => texpresso::Format::Bc3, _ => return None };
    let (mut w, mut h, mut out) = (top.0, top.1, Vec::new());
    if w < 8 || h < 8 || top.2.len() < f.compressed_size(w, h) { return None }
    let mut px = vec![0; w * h * 4];
    f.decompress(&top.2, w, h, &mut px);
    let how = texpresso::Params { algorithm: texpresso::Algorithm::RangeFit, weights: texpresso::COLOUR_WEIGHTS_UNIFORM, weigh_colour_by_alpha: false };
    while w > 1 || h > 1 {
        let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
        let mut next = vec![0u8; nw * nh * 4];
        for (y, row) in next.chunks_exact_mut(nw * 4).enumerate() {
            for (x, p) in row.chunks_exact_mut(4).enumerate() {
                let at = |dx: usize, dy: usize| ((y * 2 + dy).min(h - 1) * w + (x * 2 + dx).min(w - 1)) * 4;
                let four = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
                for (c, v) in p.iter_mut().enumerate() { *v = (four.iter().map(|a| px[a + c] as u32).sum::<u32>() / 4) as u8 }
            }
        }
        (w, h, px) = (nw, nh, next);
        let mut packed = vec![0; f.compressed_size(w, h)];
        f.compress(&px, w, h, how, &mut packed);
        out.push((w, h, packed));
    }
    Some(out)
}

impl Index {
    /// Vehicles' packs first; `everything` adds the shared packs (weapons, pylons) at the cost of a longer scan.
    pub fn build(root: &Path, everything: bool) -> Self {
        let mut list = Vec::new();
        if everything {
            packs(&root.join("content"), &mut list);
            packs(&root.join("content.hq"), &mut list);
        } else {
            for kind in ["aircrafts", "tanks"] {
                packs(&root.join("content/base/res").join(kind), &mut list);
                packs(&root.join(format!("content.hq/hq_tex/res/hq_tex_{kind}")), &mut list);
            }
        }
        let all: Vec<_> = list.into_par_iter().filter_map(|p| directory(&p).ok().map(|t| (p, t))).collect();
        let mut best: HashMap<String, Found> = HashMap::new();
        let mut base = HashMap::new();
        let mut whole: HashMap<String, Found> = HashMap::new();
        let mut small: HashMap<String, Found> = HashMap::new();
        for (pack, texs) in all {
            for tex in texs.into_iter().filter(|t| t.size > 0 && t.width > 0) {
                if let Some(b) = tex.base_name() { base.insert(plain(&tex.name).to_string(), b.to_string()); }
                if !tex.is_paired() && whole.get(plain(&tex.name)).is_none_or(|w| w.tex.width < tex.width) {
                    whole.insert(plain(&tex.name).to_string(), Found { pack: pack.clone(), tex: tex.clone() });
                }
                if everything && !tex.is_paired() && tex.levels > 4 && small.get(plain(&tex.name)).is_none_or(|w| w.tex.levels < tex.levels) {
                    small.insert(plain(&tex.name).to_string(), Found { pack: pack.clone(), tex: tex.clone() });
                }
                let e = best.entry(plain(&tex.name).to_string());
                match e {
                    std::collections::hash_map::Entry::Vacant(v) => { v.insert(Found { pack: pack.clone(), tex }); }
                    std::collections::hash_map::Entry::Occupied(mut o) if o.get().tex.width < tex.width => { o.insert(Found { pack: pack.clone(), tex }); }
                    _ => {}
                }
            }
        }
        whole.retain(|k, _| best.get(k).is_some_and(|b| b.tex.is_paired()));
        Index { best, base, whole, small }
    }

    pub fn len(&self) -> usize { self.best.len() }
    pub fn is_empty(&self) -> bool { self.best.is_empty() }
    pub fn names(&self) -> impl Iterator<Item = &str> { self.best.keys().map(String::as_str) }
    pub fn contains(&self, name: &str) -> bool { self.best.contains_key(plain(name)) }
    pub fn size_of(&self, name: &str) -> Option<(usize, usize)> { self.best.get(plain(name)).map(|f| (f.tex.width, f.tex.height)) }
    pub fn format_of(&self, name: &str) -> Option<([u8; 4], u32)> { self.best.get(plain(name)).map(|f| (f.tex.format, f.tex.flags)) }

    /// The top level: compressed blocks, or RGBA for the few uncompressed textures.
    fn pixels(&self, name: &str, depth: u8) -> Result<(&dxp::Texture, Vec<u8>)> {
        let f = self.best.get(plain(name)).ok_or_else(|| Error::User(format!("The game has no texture called {}.", plain(name))))?;
        match (self.unpack(name, f, depth), self.whole.get(plain(name))) {
            (Err(_), Some(w)) => self.unpack(name, w, depth),
            (r, _) => r,
        }
    }

    fn unpack<'a>(&'a self, name: &str, f: &'a Found, depth: u8) -> Result<(&'a dxp::Texture, Vec<u8>)> {
        let mut file = std::fs::File::open(&f.pack)?;
        file.seek(SeekFrom::Start(f.tex.offset as u64))?;
        let mut packed = vec![0; f.tex.size];
        file.read_exact(&mut packed)?;
        if !f.tex.is_paired() { return Ok((&f.tex, f.tex.top_level(&packed)?)) }
        let base = self.base.get(plain(name)).filter(|_| depth < 4).ok_or_else(|| Error::User(format!("{} refers to a texture that is missing.", plain(name))))?;
        let (b, base_px) = self.pixels(base, depth + 1)?;
        Ok((&f.tex, f.tex.apply_to(&packed, &base_px, b.format)?))
    }

    /// A texture with its smaller sizes, none wider than `most`: `[u32 width][u32 height][format][u32 levels]`, largest first.
    pub fn chain(&self, name: &str, most: usize) -> Result<Vec<u8>> {
        let mut levels: Vec<(usize, usize, Vec<u8>)> = Vec::new();
        let mut format = *b"RGBA";
        for f in [self.best.get(plain(name)), self.small.get(plain(name))].into_iter().flatten().filter(|f| !f.tex.is_paired() && f.tex.is_blocks()) {
            if !levels.is_empty() && f.tex.format != format { continue }
            let mut file = std::fs::File::open(&f.pack)?;
            file.seek(SeekFrom::Start(f.tex.offset as u64))?;
            let mut packed = vec![0; f.tex.size];
            file.read_exact(&mut packed)?;
            format = f.tex.format;
            let least = levels.last().map_or(usize::MAX, |l| l.0);
            levels.extend(f.tex.all_levels(&packed)?.into_iter().filter(|l| l.0 < least));
        }
        if levels.is_empty() {
            let (tex, px) = self.pixels(name, 0)?;
            if !tex.is_blocks() { return self.read(name) }
            format = tex.format;
            levels.push((tex.width, tex.height, px));
        }
        if let Some(l) = levels.last().and_then(|l| smaller(l, &format)) { levels.extend(l) }
        if levels.iter().any(|l| l.0 <= most) { levels.retain(|l| l.0 <= most); }
        let mut out = Vec::new();
        out.extend((levels[0].0 as u32).to_le_bytes());
        out.extend((levels[0].1 as u32).to_le_bytes());
        out.extend(format);
        out.extend((levels.len() as u32).to_le_bytes());
        levels.iter().for_each(|l| out.extend(&l.2));
        Ok(out)
    }

    /// Many of them in one answer: `[u32 count][u32 length of each]`, then each as `chain` gives it. One that cannot be read has length 0.
    pub fn chains(&self, wanted: &[(String, usize)]) -> Vec<u8> {
        let all: Vec<Vec<u8>> = wanted.par_iter().take(512).map(|(n, most)| self.chain(n, *most).unwrap_or_default()).collect();
        let mut out = Vec::with_capacity(4 + all.iter().map(|b| b.len() + 4).sum::<usize>());
        out.extend((all.len() as u32).to_le_bytes());
        all.iter().for_each(|b| out.extend((b.len() as u32).to_le_bytes()));
        all.iter().for_each(|b| out.extend(b));
        out
    }

    /// `[u32 width][u32 height][4 bytes format][u32 0]` then the pixels; the browser uploads compressed blocks to the GPU as they are.
    pub fn read(&self, name: &str) -> Result<Vec<u8>> {
        let (tex, px) = self.pixels(name, 0)?;
        let mut out = Vec::with_capacity(px.len() + 16);
        out.extend((tex.width as u32).to_le_bytes());
        out.extend((tex.height as u32).to_le_bytes());
        out.extend(if tex.is_blocks() { tex.format } else { *b"RGBA" });
        out.extend(0u32.to_le_bytes());
        out.extend(px);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn smaller_sizes() {
        let f = texpresso::Format::Bc1;
        let mut top = vec![0; f.compressed_size(16, 8)];
        f.compress(&[200u8; 16 * 8 * 4], 16, 8, texpresso::Params::default(), &mut top);
        let l = super::smaller(&(16, 8, top), b"DXT1").unwrap();
        assert_eq!(l.iter().map(|l| (l.0, l.1)).collect::<Vec<_>>(), [(8, 4), (4, 2), (2, 1), (1, 1)]);
        let mut px = [0; 4];
        f.decompress(&l[3].2, 1, 1, &mut px);
        assert!(px[..3].iter().all(|v| v.abs_diff(200) < 6), "{px:?}");
        assert!(super::smaller(&(16, 8, vec![]), b"BC7 ").is_none());
    }
}
