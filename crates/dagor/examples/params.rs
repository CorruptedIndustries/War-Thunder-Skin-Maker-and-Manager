//! cargo run --release --example params -- <War Thunder dir> <model>...   material parameters from dynModelDesc.bin
use dagor::blk;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let d = blk::parse(&std::fs::read(std::path::Path::new(&a[0]).join("content/base/res/dynModelDesc.bin"))?)?;
    for m in &a[1..] {
        let Some(b) = d.block(m) else { println!("{m}: none"); continue };
        let tex: Vec<_> = b.block("tex").map(|t| t.params.iter().map(|(_, v)| format!("{v:?}")).collect()).unwrap_or_default();
        for x in b.block("matR").map(|x| x.blocks.as_slice()).unwrap_or_default() {
            println!("{m:18} {:28} t0={:44} {}", x.str("cls").unwrap_or(""), x.int("t0").and_then(|i| tex.get(i as usize)).cloned().unwrap_or_default(), x.str("par").unwrap_or("").replace("\r\n", "; ").replace('\n', "; "));
        }
    }
    Ok(())
}
