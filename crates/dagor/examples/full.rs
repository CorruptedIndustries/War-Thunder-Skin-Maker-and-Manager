//! cargo run --release -p dagor --example full -- <archive> <file.blk> [only these blocks at the top]...   a settings file with everything in it
use dagor::{blk::Block, vromfs::Archive};
fn show(b: &Block, d: usize) { let p = "  ".repeat(d); for (n, v) in &b.params { println!("{p}{n} = {v:?}") } for c in &b.blocks { println!("{p}{} {{", c.name); show(c, d + 1); println!("{p}}}") } }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let b = Archive::open(&std::fs::read(&a[0])?)?.blk(&a[1])?;
    if a.len() < 3 { show(&b, 0) } else { for c in b.blocks.iter().filter(|c| a[2..].contains(&c.name)) { println!("{} {{", c.name); show(c, 1) } }
    Ok(())
}
