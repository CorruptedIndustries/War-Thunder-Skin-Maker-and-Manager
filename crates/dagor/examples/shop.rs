//! cargo run --release -p dagor --example shop -- <char.vromfs.bin> <country> <kind>
use dagor::vromfs::Archive;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let v = Archive::open(&std::fs::read(&a[0])?)?;
    let shop = v.blk("config/shop.blk")?;
    let k = shop.block(&a[1]).and_then(|c| c.block(&a[2])).ok_or("missing")?;
    println!("params {:?}", k.params);
    for (i, r) in k.blocks.iter().enumerate() {
        println!("== {} {i} {:?}", r.name, r.params);
        for u in &r.blocks { println!("  {} {:?}{}", u.name, u.params, u.blocks.iter().map(|b| format!("\n     - {} {:?}", b.name, b.params)).collect::<String>()) }
    }
    let w = v.blk("config/wpcost.blk")?;
    for id in &a[3..] { if let Some(b) = w.block(id) { println!("{id}: {:?}", b.params) } }
    Ok(())
}
