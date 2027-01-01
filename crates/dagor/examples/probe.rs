//! cargo run --release --example probe -- <War Thunder dir> <pack.grp relative to base/res> <model> [out.bin]
use dagor::{blk, grp, model, skeleton};
use std::{collections::BTreeMap, path::Path};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    let res = Path::new(&a[1]).join("content/base/res");
    let t = std::time::Instant::now();
    let desc = blk::parse(&std::fs::read(res.join("dynModelDesc.bin"))?)?;
    println!("desc: {} models in {:?}", desc.blocks.len(), t.elapsed());
    let data = std::fs::read(res.join(&a[2]))?;
    let dir = grp::directory(&data, data.len())?;
    let get = |n: &str| dir.iter().find(|e| e.name == n).map(|e| &data[e.offset..e.offset + e.size]);
    let nodes = skeleton::parse(get(&format!("{}_skeleton", a[3])).ok_or("no skeleton")?)?;
    let m = model::parse(get(&a[3]).ok_or("no model")?, desc.block(&a[3]))?;
    println!("bbox {:?} scale {:?} offset {:?}", m.bbox, m.pos_scale, m.pos_offset);
    for v in &m.vdata {
        println!("vdata {} verts stride {} flags {:#x} idx {} channels {:?}", v.count, v.stride, v.flags, v.indices.len(),
            v.channels.iter().map(|c| (c.ty, c.usage, c.index)).collect::<Vec<_>>());
    }
    for l in &m.lods { println!("lod range {} rigids {} skins {}", l.range, l.rigids.len(), l.skins); }
    let mut by_mat: BTreeMap<usize, (usize, usize)> = BTreeMap::new();
    let mut out: Vec<u8> = Vec::new();
    let (mut wlo, mut whi) = ([f32::MAX; 3], [f32::MIN; 3]);
    let (mut uv_lo, mut uv_hi, mut missing) = ([f32::MAX; 2], [f32::MIN; 2], 0);
    for rg in &m.lods[0].rigids {
        let world = nodes.iter().find(|n| n.name == rg.node).map(|n| n.world);
        if world.is_none() { missing += 1; }
        let w = world.unwrap_or(skeleton::IDENTITY);
        for e in &rg.elems {
            let mesh = m.mesh(e)?;
            let s = by_mat.entry(e.material).or_default();
            s.0 += 1; s.1 += e.faces;
            for uv in &mesh.uvs { for k in 0..2 { uv_lo[k] = uv_lo[k].min(uv[k]); uv_hi[k] = uv_hi[k].max(uv[k]); } }
            for &i in &mesh.indices {
                let (p, n, t) = (mesh.positions[i as usize], mesh.normals[i as usize], mesh.uvs[i as usize]);
                let f = |v: [f32; 3], o: f32| -> [f32; 3] { std::array::from_fn(|r| w[r] * v[0] + w[4 + r] * v[1] + w[8 + r] * v[2] + w[12 + r] * o) };
                let wp = f(p, 1.); for k in 0..3 { wlo[k] = wlo[k].min(wp[k]); whi[k] = whi[k].max(wp[k]); }
                for x in f(p, 1.).iter().chain(&f(n, 0.)).chain(&t).chain(&[e.material as f32]) { out.extend(x.to_le_bytes()); }
            }
        }
    }
    println!("assembled bbox {wlo:?} {whi:?}");
    println!("nodes {} rigids without node {missing}; uv {uv_lo:?}..{uv_hi:?}; {:?}", nodes.len(), t.elapsed());
    for (i, (parts, faces)) in by_mat {
        let mt = m.materials.get(i).cloned().unwrap_or_default();
        println!("mat {i:3} {faces:6} faces {parts:4} parts {:34} {:?}", mt.class, mt.textures.iter().flatten().collect::<Vec<_>>());
    }
    if let Some(p) = a.get(4) { std::fs::write(p, out)?; }
    Ok(())
}
