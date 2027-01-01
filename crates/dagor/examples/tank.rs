//! cargo run --release -p dagor --example tank -- <aces.vromfs.bin> <vehicle id>
use dagor::{blk::Block, vromfs::Archive};
fn show(b: &Block, d: usize) { let p = "  ".repeat(d); for (n, v) in b.params.iter().take(14) { println!("{p}{n} = {v:?}") } if d < 3 { for c in b.blocks.iter().filter(|c| d > 0 || ["model", "skin", "camouflage", "VehiclePhys", "damageParts"].iter().any(|k| c.name.contains(k))).take(8) { println!("{p}{} {{", c.name); show(c, d + 1); } } }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let v = Archive::open(&std::fs::read(&a[0])?)?;
    show(&v.blk(&format!("gamedata/units/tankmodels/{}.blk", a[1]))?, 0);
    Ok(())
}
