//! cargo run --release -p dagor --example dump -- <archive> <out dir> <exact name>...   writes settings files out as text
use dagor::{blk::Block, vromfs::Archive};
fn show(b: &Block, d: usize, o: &mut String) {
    let p = "  ".repeat(d);
    for (n, v) in &b.params { o.push_str(&format!("{p}{n} = {v:?}\n")) }
    for c in &b.blocks { o.push_str(&format!("{p}{} {{\n", c.name)); show(c, d + 1, o); o.push_str(&format!("{p}}}\n")) }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let v = Archive::open(&std::fs::read(&a[0])?)?;
    for n in &a[2..] {
        let to = std::path::Path::new(&a[1]).join(n.replace('/', "~"));
        if n.ends_with(".blk") { let mut o = String::new(); show(&v.blk(n)?, 0, &mut o); std::fs::write(to, o)? } else { std::fs::write(to, v.read(n).ok_or("missing")?)? }
    }
    Ok(())
}
