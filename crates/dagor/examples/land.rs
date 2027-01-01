//! cargo run --release -p dagor --example land -- <level.bin> [x z]   what the land of a level is made of, and what lies at a place
use dagor::land::{block, Heights, Land};
fn show(b: &dagor::blk::Block, d: usize) {
    let p = "  ".repeat(d);
    for (n, v) in &b.params { println!("{p}{n} = {v:?}") }
    for c in &b.blocks { println!("{p}{} {{", c.name); show(c, d + 1); println!("{p}}}") }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let d = std::fs::read(&a[0])?;
    let t = std::time::Instant::now();
    let land = Land::parse(block(&d, b"lmap")?.ok_or("no land mesh")?)?;
    println!("land mesh in {:?}: {:?} cells of {} m from {:?}", t.elapsed(), land.across, land.cell, land.origin);
    let t = std::time::Instant::now();
    let h = Heights::parse(block(&d, b"\0HM2")?.ok_or("no height map")?)?;
    println!("heights in {:?}: {:?} at {:?} step {} from {} by {}", t.elapsed(), h.across, h.at, h.step, h.min, h.scale);
    for (n, c) in &land.classes { println!("class {n}"); show(c, 1) }
    let (x, z): (f32, f32) = (a.get(1).map_or(379.2, |v| v.parse().unwrap()), a.get(2).map_or(588.8, |v| v.parse().unwrap()));
    println!("height at {x}, {z}: {:?}", h.height(x, z));
    for i in 0..land.cells() {
        let c = land.corner(i);
        if !(c[0]..c[0] + land.cell).contains(&x) || !(c[1]..c[1] + land.cell).contains(&z) { continue }
        println!("cell {i} at {c:?} mixes {:?}", land.weights.mixes[i]);
    }
    let mut here = Vec::new();
    for i in 0..land.cells() {
        let c = land.corner(i);
        if c[0] > x + 60. || c[1] > z + 60. || c[0] + land.cell < x - 60. || c[1] + land.cell < z - 60. { continue }
        for p in land.decals(i)? {
            let near = p.indices.chunks_exact(3).filter(|t| { let c = [0, 2].map(|k| t.iter().map(|&i| p.positions[i as usize][k]).sum::<f32>() / 3.); (c[0] - x).hypot(c[1] - z) < 60. }).count();
            if near > 0 { here.push((land.materials[p.material].int(2).unwrap_or(0), p.material, near, p)); }
        }
    }
    
    for (order, m, near, p) in here {
        let mt = &land.materials[m];
        let (y0, y1) = p.positions.iter().fold((f32::MAX, f32::MIN), |a, p| (a.0.min(p[1]), a.1.max(p[1])));
        println!("{order:4} m{m:<2} {near:5} near {:?} y {y0:.2}..{y1:.2} opacity {:.2}..{:.2} {:?}", mt.textures.iter().flatten().collect::<Vec<_>>(), p.opacity.iter().cloned().fold(9., f32::min), p.opacity.iter().cloned().fold(0., f32::max), mt.vars.iter().map(|v| f32::from_bits(v[0])).collect::<Vec<_>>());
    }
    Ok(())
}
