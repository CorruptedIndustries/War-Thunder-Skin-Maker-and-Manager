//! cargo run --release -p hangar-core --example tree -- <game folder> <out folder>: what the tree and its pictures look like, for every nation.
use hangar_core::{catalog, pictures};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let root = std::path::Path::new(&a[0]);
    let t = std::time::Instant::now();
    let all = catalog::load(root, "English")?;
    println!("{} vehicles in {:?}", all.len(), t.elapsed());
    let flags = pictures::flags(root)?;
    println!("flags: {:?}", flags.iter().map(|(k, v)| (k.as_str(), v.len())).collect::<Vec<_>>());
    let raw = dagor::vromfs::Archive::open(&std::fs::read(root.join("ui/atlases.vromfs.bin"))?)?;
    let mut kinds = std::collections::BTreeMap::new();
    for v in &all {
        let what = match raw.read(&format!("units/{}.ddsx", v.id)).map(dagor::dxp::single) {
            Some(Ok((t, _))) => format!("{} {}x{} packed {}", String::from_utf8_lossy(&t.format).escape_debug(), t.width, t.height, t.flags >> 29),
            Some(Err(e)) => e.to_string(),
            None => format!("none ({})", v.id),
        };
        *kinds.entry(what).or_insert(0) += 1;
    }
    println!("{kinds:#?}");
    let zero = all.iter().filter(|v| v.br[1] == 1.0 && v.rank > 1).map(|v| v.id.as_str()).collect::<Vec<_>>();
    println!("rank above I but rated 1.0: {zero:?}");
    let ids: Vec<String> = all.iter().filter(|v| v.nation == "japan" && v.kind == "aviation").map(|v| v.id.clone()).collect();
    let t = std::time::Instant::now();
    let png = pictures::sheet(root, &ids)?;
    println!("sheet of {}: {} KB in {:?}", ids.len(), png.len() / 1024, t.elapsed());
    std::fs::write(std::path::Path::new(&a[1]).join("sheet.png"), png)?;
    for v in all.iter().filter(|v| v.nation == "japan" && ["f-4ej", "f_2a_adtw", "f-5e_fcu_thailand", "f-86f-40_japan", "av_8s_thailand"].contains(&v.id.as_str())) { println!("{}", serde_json::to_string(v)?) }
    Ok(())
}
