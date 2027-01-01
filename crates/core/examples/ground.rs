//! cargo run --release -p hangar-core --example ground -- <War Thunder dir> [level]...   what the page would get for the land of a level, and how long it takes
use hangar_core::{ground, textures::Index};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let root = std::path::Path::new(&a[0]);
    let t = std::time::Instant::now();
    let index = Index::build(root, true);
    println!("{} textures listed in {:?}", index.len(), t.elapsed());
    let levels: Vec<&str> = if a.len() > 1 { a[1..].iter().map(String::as_str).collect() } else { vec!["hangar_field_premium", "hangar_field_winter", "hangar_field_showroom"] };
    for level in levels {
        let t = std::time::Instant::now();
        let b = match ground::buffer(root, level, [379.2, -588.8], &index) { Ok(b) => b, Err(e) => { println!("{level}: {e}"); continue } };
        let took = t.elapsed();
        let n = u32::from_le_bytes(b[..4].try_into()?) as usize;
        let h: serde_json::Value = serde_json::from_slice(&b[4..4 + n])?;
        let len = |k: &str| h[k].as_array().map_or(0, Vec::len);
        println!("{level}: {} KB in {took:?}, header {} KB, {} decals of {} materials, {} vertices, {} triangles, classes {:?}", b.len() / 1024, n / 1024, len("decals"), len("materials"), h["vertices"], h["indices"].as_u64().unwrap_or(0) / 3, h["classes"].as_array().map(|c| c.iter().map(|c| c["name"].as_str().unwrap_or("")).collect::<Vec<_>>()));
        for g in h["heights"].as_array().into_iter().flatten() { println!("   heights {}", serde_json::to_string(g)?) }
        for m in h["materials"].as_array().into_iter().flatten() { for k in ["color", "surface"] { let t = m[k].as_str().unwrap_or(""); if !t.is_empty() && !index.contains(t) { println!("   missing {t}") } } }
    }
    Ok(())
}
