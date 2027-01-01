//! cargo run --release --example thing -- <War Thunder dir> <pack.grp> <name filter> [more]
//! Size, detail and materials of the static models in a pack.
use dagor::{blk, grp, model};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    let res = std::path::Path::new(&a[1]).join("content/base/res");
    let desc = blk::parse(&std::fs::read(res.join("riDesc.bin"))?)?;
    let data = std::fs::read(res.join(&a[2]))?;
    for e in grp::directory(&data, data.len())?.iter().filter(|e| e.class == grp::CLASS_STATIC && a[3..].iter().any(|f| e.name.contains(f.as_str()))) {
        let m = match model::parse_static(&data[e.offset..e.offset + e.size], desc.block(&e.name)) { Ok(m) => m, Err(x) => { println!("{}: {x}", e.name); continue } };
        println!("{} box {:?} lods {:?}", e.name, m.bbox, m.lods.iter().map(|l| (l.range as i32, l.rigids[0].elems.iter().map(|e| e.faces).sum::<usize>())).collect::<Vec<_>>());
        if a.len() > 4 && a[4] == "-q" { continue }
        for el in &m.lods[0].rigids[0].elems {
            let mt = m.materials.get(el.material).cloned().unwrap_or_default();
            let g = m.mesh(el);
            println!("   {:6} faces {:34} {:?} {}", el.faces, mt.class, mt.textures.iter().map(|t| t.as_deref().unwrap_or("-")).collect::<Vec<_>>().join(" ").trim_end_matches(" -").to_string(), mt.params.replace("\r\n", "; ").replace('\n', "; "));
            match g { Ok(g) => { let f = |k: usize| { let v: Vec<f32> = g.positions.iter().map(|p| p[k]).collect(); (v.iter().cloned().fold(f32::MAX, f32::min), v.iter().cloned().fold(f32::MIN, f32::max)) }; println!("          x {:?} y {:?} z {:?} uv0 {:?} ch {:?}", f(0), f(1), f(2), g.uvs.first(), m.vdata[el.vdata].channels.iter().map(|c| (c.ty, c.usage, c.index)).collect::<Vec<_>>()); } Err(x) => println!("          {x}") }
        }
    }
    Ok(())
}
