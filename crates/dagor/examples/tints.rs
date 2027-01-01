//! cargo run --release -p dagor --example tints -- <level.bin> [name part]   the two ends of the tint of every kind of thing placed in a level
use dagor::level;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let file = std::fs::read(&a[0])?;
    for (tag, data) in level::blocks(&file)? { if tag != "RIGz" { continue } for (i, l) in level::placed(data)?.iter().enumerate() { for p in &l.pools {
        if a.get(1).is_some_and(|w| !p.name.contains(w.as_str())) { continue }
        let near = p.places.iter().map(|m| ((m[9] - 379.2).powi(2) + (m[11] - 588.8).powi(2)).sqrt()).fold(f32::MAX, f32::min);
        println!("{i} {:08x} {:08x} {:6} near {near:6.0} {}", p.tint[0], p.tint[1], p.places.len(), p.name);
    } } }
    Ok(())
}
