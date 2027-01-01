//! The small pictures the game's own menus use for each vehicle, and the nations' flags. Read from the install when needed.
use crate::{Error, Result};
use dagor::{dxp, vromfs::Archive};
use rayon::prelude::*;
use std::{collections::BTreeMap, path::Path};

/// Every picture is drawn into a cell of this size, in the order asked for, `ACROSS` to a row.
pub const CELL: (usize, usize) = (184, 68);
pub const ACROSS: usize = 16;

fn open(root: &Path) -> Result<Archive> { Ok(Archive::open(&std::fs::read(root.join("ui/atlases.vromfs.bin"))?)?) }

fn rgba(data: &[u8]) -> Result<(usize, usize, Vec<u8>)> {
    let (t, packed) = dxp::single(data)?;
    let px = t.top_level(packed)?;
    if !t.is_blocks() { return Ok((t.width, t.height, px)) }
    let format = match &t.format {
        b"DXT1" => texpresso::Format::Bc1,
        b"DXT3" => texpresso::Format::Bc2,
        b"DXT5" => texpresso::Format::Bc3,
        f => return Err(Error::User(format!("This picture is stored in a way this app cannot read ({}).", String::from_utf8_lossy(f)))),
    };
    let mut out = vec![0; t.width * t.height * 4];
    format.decompress(&px, t.width, t.height, &mut out);
    Ok((t.width, t.height, out))
}

/// One vehicle or folder, as an image. `None` when the game has no picture for it.
fn picture(a: &Archive, id: &str) -> Option<image::RgbaImage> {
    let (w, h, px) = rgba(a.read(&format!("units/{id}.ddsx"))?).ok()?;
    image::RgbaImage::from_raw(w as u32, h as u32, px)
}

/// A PNG sheet with one cell per id; a missing picture leaves its cell empty.
pub fn sheet(root: &Path, ids: &[String]) -> Result<Vec<u8>> {
    let a = open(root)?;
    let (cw, ch) = (CELL.0 as u32, CELL.1 as u32);
    let cells: Vec<_> = ids.par_iter().map(|id| picture(&a, id).map(|p| {
        let k = (cw as f32 / p.width() as f32).min(ch as f32 / p.height() as f32);
        if k == 1.0 { p } else { image::imageops::resize(&p, (p.width() as f32 * k) as u32, (p.height() as f32 * k) as u32, image::imageops::FilterType::Triangle) }
    })).collect();
    let mut out = image::RgbaImage::new(cw * ACROSS as u32, ch * ids.len().div_ceil(ACROSS).max(1) as u32);
    for (i, p) in cells.iter().enumerate().filter_map(|(i, p)| Some((i, p.as_ref()?))) {
        let (x, y) = ((i % ACROSS) as u32 * cw, (i / ACROSS) as u32 * ch);
        image::imageops::replace(&mut out, p, x.into(), (y + (ch - p.height()) / 2).into());
    }
    let mut png = std::io::Cursor::new(Vec::new());
    out.write_with_encoder(image::codecs::png::PngEncoder::new_with_quality(&mut png, image::codecs::png::CompressionType::Fast, image::codecs::png::FilterType::Sub))?;
    Ok(png.into_inner())
}

/// Flags as SVG text, by nation id.
pub fn flags(root: &Path) -> Result<BTreeMap<String, String>> {
    let a = open(root)?;
    Ok(["usa", "germany", "ussr", "britain", "japan", "china", "italy", "france", "sweden", "israel"].into_iter()
        .filter_map(|n| Some((n.to_string(), String::from_utf8(a.read(&format!("gameuiskin/country_{n}.svg"))?.to_vec()).ok()?))).collect())
}
