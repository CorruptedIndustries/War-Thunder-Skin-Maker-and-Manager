//! cargo run --release --example node -- <War Thunder dir> <pack.grp> <model> <node prefix>   what a model draws at a node, at every level of detail
use dagor::{blk, grp, model};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    let res = std::path::Path::new(&a[1]).join("content/base/res");
    let desc = blk::parse(&std::fs::read(res.join("dynModelDesc.bin"))?)?;
    let data = std::fs::read(res.join(&a[2]))?;
    let dir = grp::directory(&data, data.len())?;
    let e = dir.iter().find(|e| e.name == a[3]).ok_or("no model")?;
    let m = model::parse(&data[e.offset..e.offset + e.size], desc.block(&a[3]))?;
    for (l, lod) in m.lods.iter().enumerate() {
        for r in lod.rigids.iter().filter(|r| r.node.starts_with(&a[4])) {
            for x in &r.elems { let t = m.materials.get(x.material).cloned().unwrap_or_default(); println!("lod {l} {:14} {:6} faces mat {:2} {} {} {:?}", r.node, x.faces, x.material, t.class, t.params.replace("\r\n", " "), t.textures.first()); }
        }
    }
    Ok(())
}
