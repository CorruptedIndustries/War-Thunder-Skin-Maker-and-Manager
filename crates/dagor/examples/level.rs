//! cargo run --release -p dagor --example level -- <level.bin> [x y z radius]
//! What a location is made of, and what stands near a place.
use dagor::level;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let t = std::time::Instant::now();
    let file = std::fs::read(&a[0])?;
    let blocks = level::blocks(&file)?;
    println!("{} ", blocks.iter().map(|(n, d)| format!("{n}:{}", d.len())).collect::<Vec<_>>().join(" "));
    let near: Vec<f32> = a[1..].iter().filter_map(|v| v.parse().ok()).collect();
    for (tag, d) in &blocks {
        if tag == "RqRL" { println!("{:?}", &d[..d.len().min(64)]); let n = level::names(d); println!("asks for {} names: {:?}", n.len(), &n[..n.len().min(12)]); }
        if tag != "RIGz" { continue }
        for (i, l) in level::placed(d)?.iter().enumerate() {
            println!("layer {i}: {} pools, {} placed, grid {:?} of {} m from {:?}, scattered by {:?}", l.pools.len(), l.pools.iter().map(|p| p.places.len()).sum::<usize>(), l.cells, l.cell, l.origin, l.classes);
            if let [x, y, z, r] = near[..] {
                for p in &l.pools {
                    let d = |m: &level::Matrix| ((m[9] - x).powi(2) + (m[10] - y).powi(2) + (m[11] - z).powi(2)).sqrt();
                    let mut v: Vec<_> = p.places.iter().filter(|m| d(m) < r).collect();
                    v.sort_by(|a, b| d(a).total_cmp(&d(b)));
                    if !v.is_empty() { println!("  {:4} {}{} {:08x}-{:08x} {}", v.len(), p.name, if p.upright { " ^" } else { "" }, p.tint[0], p.tint[1], v.iter().take(3).map(|m| format!("[{:.1} {:.1} {:.1} yaw {:.0} size {:.2}]", m[9] - x, m[10] - y, m[11] - z, m[2].atan2(m[0]).to_degrees(), (m[3] * m[3] + m[4] * m[4] + m[5] * m[5]).sqrt())).collect::<Vec<_>>().join(" ")) }
                }
            }
        }
    }
    println!("{:?}", t.elapsed());
    Ok(())
}
