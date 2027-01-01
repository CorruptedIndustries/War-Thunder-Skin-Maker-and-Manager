//! The land around the aircraft, from the level the game itself uses as its hangar: heights, what lies on it (slabs, joints,
//! painted lines, puddles) and the rules by which the game mixes its textures. The page paints it from above once and lays
//! the result over the land; textures come through `surface`. Read from the player's install, never copied or shipped.
use crate::{textures::Index, Error, Result};
use dagor::{blk::{Block, Value as Setting}, land::{self, Heights, Land}, vromfs::Archive};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// A level's file. The checks run on a stand-in for the game that has no levels, so they say where to look.
pub fn level_file(root: &Path, name: &str) -> Result<PathBuf> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { return Err(Error::User(format!("{name} is not the name of a level."))) }
    let file = format!("{name}.bin");
    let elsewhere = std::env::var_os("HANGAR_LEVELS").map(|d| PathBuf::from(d).join(&file));
    elsewhere.into_iter().chain([root.join("levels").join(&file)]).find(|p| p.is_file()).ok_or_else(|| Error::User(format!("The game has no level called {name}.")))
}

/// Settings as `{ name, values, blocks }`. A name given more than once becomes a list.
fn settings(b: &Block) -> Value {
    let mut values = Map::new();
    for (k, v) in &b.params {
        let v = match v {
            Setting::Str(s) => json!(s.trim_end_matches('*')),
            Setting::Int(i) => json!(i),
            Setting::Real(r) => json!(r),
            Setting::Bool(b) => json!(b),
            Setting::Reals(r) => json!(r),
            Setting::Ints(i) => json!(i),
            Setting::Color(c) => json!(c),
            Setting::Int64(i) => json!(i),
        };
        match values.get_mut(k) {
            None => { values.insert(k.clone(), v); }
            Some(Value::Array(a)) if a.first().is_some_and(|f| f.is_string()) => a.push(v),
            Some(was) if was.is_string() => *was = json!([was.clone(), v]),
            Some(_) => {}
        }
    }
    json!({ "name": b.name, "values": values, "blocks": b.blocks.iter().map(settings).collect::<Vec<_>>() })
}

struct Bin(Vec<u8>);
impl Bin {
    fn add(&mut self, bytes: impl IntoIterator<Item = u8>) -> usize {
        self.0.resize(self.0.len().next_multiple_of(4), 0);
        let at = self.0.len();
        self.0.extend(bytes);
        at
    }
}

/// Heights on a grid with z turned round, so that the first row is the one with the smallest z on the page.
fn grid(bin: &mut Bin, at: [f32; 2], step: f32, across: [usize; 2], height: impl Fn(usize, usize) -> f32) -> Value {
    let all: Vec<f32> = (0..across[1]).rev().flat_map(|z| (0..across[0]).map(move |x| (x, z))).map(|(x, z)| height(x, z)).collect();
    let (lo, hi) = all.iter().fold((f32::MAX, f32::MIN), |a, &h| (a.0.min(h), a.1.max(h)));
    let scale = ((hi - lo) / 65535.).max(1e-6);
    let data = bin.add(all.iter().flat_map(|h| (((h - lo) / scale).round() as u16).to_le_bytes()));
    json!({ "at": [at[0], -(at[1] + (across[1] - 1) as f32 * step)], "step": step, "across": across, "min": lo, "scale": scale, "data": data })
}

/// `[u32 header length][JSON header][binary]`. Places are map coordinates with z negated; `around` is one of them.
pub fn buffer(root: &Path, name: &str, around: [f32; 2], textures: &Index) -> Result<Vec<u8>> {
    let file = std::fs::read(level_file(root, name)?)?;
    let part = |tag: &[u8; 4]| land::block(&file, tag)?.ok_or_else(|| Error::User(format!("The level {name} has no land.")));
    let land = Land::parse(part(b"lmap")?)?;
    let heights = Heights::parse(part(b"\0HM2")?).ok();
    let mut bin = Bin(Vec::new());

    // Fine near the aircraft, coarse to the horizon. The height map covers the middle, the land mesh the rest.
    let mut grids = Vec::new();
    if let Some(h) = &heights {
        let half = 192;
        let from = [around[0], -around[1]].iter().enumerate().map(|(k, v)| (((v - h.at[k]) / h.step) as isize - half as isize).clamp(0, h.across[k].saturating_sub(2 * half + 1) as isize) as usize).collect::<Vec<_>>();
        let n = [0, 1].map(|k| (2 * half + 1).min(h.across[k]));
        grids.push(grid(&mut bin, [h.at[0] + from[0] as f32 * h.step, h.at[1] + from[1] as f32 * h.step], h.step, n, |x, z| h.point(from[0] + x, from[1] + z)));
        grids.push(grid(&mut bin, h.at, h.step * 4., [h.across[0] / 4, h.across[1] / 4], |x, z| h.point(x * 4, z * 4)));
    }
    let (at, n) = (land.corner(0), [0, 1].map(|k| (land.across[k] as f32 * land.cell / 16.) as usize + 1));
    let mesh = land.grid(at, 16., n)?;
    let least = mesh.iter().flatten().copied().fold(f32::MAX, f32::min);
    grids.push(grid(&mut bin, at, 16., n, |x, z| {
        let own = || mesh[z * n[0] + x];
        heights.as_ref().and_then(|h| h.height(at[0] + x as f32 * 16., at[1] + z as f32 * 16.)).or_else(own).unwrap_or(if least < f32::MAX { least } else { 0. })
    }));

    let w = &land.weights;
    let mixes: Vec<Value> = w.mixes.iter().map(|m| json!([m.pages[0], m.pages[1], m.classes])).collect();
    let weights = json!({ "cell": land.cell, "across": land.across, "origin": land.origin, "inner": w.inner, "border": land::BORDER, "page": w.page, "perRow": w.per_row, "width": w.width, "height": w.height, "mixes": mixes, "data": bin.add(w.blocks.iter().copied()) });

    // A map of numbers, one for each half metre, is the only texture that cannot go to the page as it is packed.
    let mut maps = Vec::new();
    for (_, c) in &land.classes {
        let Some(map) = c.block("landClassTextures").and_then(|t| t.str("indices")).map(|t| t.trim_end_matches('*')) else { continue };
        let Ok(b) = textures.read(map) else { continue };
        if &b[8..12] != b"RGBA" { continue }
        let size = |k: usize| u32::from_le_bytes(b[k..k + 4].try_into().unwrap());
        maps.push(json!({ "name": map, "width": size(0), "height": size(4), "data": bin.add(b[16..].chunks_exact(4).map(|p| p[0])) }));
    }

    // They lie over each other in the order they are stored: soil along a road comes before the road that covers it.
    let mut list = Vec::new();
    for cell in 0..land.cells() { for p in land.decals(cell)? { if land.materials.get(p.material).is_some_and(|m| m.class.starts_with("land_mesh_height_decal")) { list.push(p) } } }
    let (mut points, mut index, mut decals) = (Vec::<f32>::new(), Vec::<u32>::new(), Vec::new());
    for p in &list {
        let (base, first) = ((points.len() / 5) as u32, index.len());
        let mut area = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for ((at, uv), o) in p.positions.iter().zip(&p.uvs).zip(&p.opacity) {
            let (x, z) = (at[0], -at[2]);
            area = [area[0].min(x), area[1].min(z), area[2].max(x), area[3].max(z)];
            points.extend([x, z, uv[0], uv[1], *o]);
        }
        index.extend(p.indices.iter().map(|i| i + base));
        decals.push(json!([p.material, first, p.indices.len(), area]));
    }
    let materials: Vec<Value> = land.materials.iter().map(|m| {
        let t = |k: usize| m.textures.get(k).cloned().flatten().unwrap_or_default().trim_end_matches('*').to_string();
        let r = |k: usize, other: f32| m.real(k).filter(|v| v.is_finite()).unwrap_or(other);
        json!({ "color": t(0), "surface": t(2), "above": m.int(3).unwrap_or(0) != 0, "bump": r(4, 0.01), "low": r(5, 0.), "high": r(6, 0.), "puddle": r(8, 0.5), "tint": m.four(10).unwrap_or([1.; 4]) })
    }).collect();

    let mut head = json!({
        "level": name, "around": around, "heights": grids, "weights": weights, "maps": maps, "decals": decals, "materials": materials,
        "points": bin.add(points.iter().flat_map(|v| v.to_le_bytes())), "vertices": points.len() / 5,
        "index": bin.add(index.iter().flat_map(|v| v.to_le_bytes())), "indices": index.len(),
        "classes": land.classes.iter().map(|(n, b)| { let mut v = settings(b); v["name"] = json!(n); v }).collect::<Vec<_>>(),
    });
    // One texture over all of the land gives it its large patches of colour.
    if let Some(m) = land::block(&file, b"lmct")?.and_then(|b| b.get(4..4 + u32::from_le_bytes(b.get(..4)?.try_into().ok()?) as usize)) { head["tint"] = json!(String::from_utf8_lossy(m).trim_end_matches(['\0', '*'])); }
    if let Ok(b) = std::fs::read(root.join("aces.vromfs.bin")).map_err(Error::from).and_then(|f| Ok(Archive::open(&f)?.blk(&format!("levels/{name}.blk"))?)) {
        let mut s = settings(&b);
        if let Some(l) = s["blocks"].as_array_mut() { l.retain(|b| ["micro_details", "randomGrass", "shader_vars"].iter().any(|n| b["name"] == *n)); }
        head["settings"] = s;
    }
    let mut head = serde_json::to_vec(&head)?;
    head.resize(head.len().next_multiple_of(4), b' ');
    let mut all = (head.len() as u32).to_le_bytes().to_vec();
    all.extend(head);
    all.extend(bin.0);
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_names_become_a_list() {
        let b = Block { name: "micro".into(), params: vec![("t".into(), Setting::Str("a*".into())), ("t".into(), Setting::Str("b*".into())), ("t".into(), Setting::Str("c".into())), ("k".into(), Setting::Real(0.5))], blocks: vec![Block { name: "in".into(), ..Default::default() }] };
        let v = settings(&b);
        assert_eq!(v["values"]["t"], json!(["a", "b", "c"]));
        assert_eq!(v["values"]["k"], json!(0.5));
        assert_eq!(v["blocks"][0]["name"], "in");
    }

    #[test]
    fn heights_are_turned_round() {
        let mut bin = Bin(vec![0; 3]);
        let g = grid(&mut bin, [10., 20.], 2., [2, 3], |x, z| (x + 10 * z) as f32);
        assert_eq!((g["at"].clone(), g["data"].clone()), (json!([10., -24.]), json!(4)));
        let at = |i: usize| u16::from_le_bytes([bin.0[4 + i * 2], bin.0[5 + i * 2]]) as f32 * g["scale"].as_f64().unwrap() as f32 + g["min"].as_f64().unwrap() as f32;
        assert!((at(0) - 20.).abs() < 0.01 && (at(5) - 1.).abs() < 0.01);
    }

    #[test]
    fn a_level_name_is_only_a_name() {
        for n in ["", "../secret", "a/b", "c:"] { assert!(level_file(Path::new("."), n).is_err()) }
    }
}
