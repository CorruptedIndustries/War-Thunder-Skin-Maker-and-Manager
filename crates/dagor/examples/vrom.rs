//! cargo run --release --example vrom -- <archive> [name-substring | =exact.blk]
use dagor::{blk::Block, vromfs::Archive};
fn show(b: &Block, d: usize, max: usize) {
    let p = "  ".repeat(d);
    for (n, v) in b.params.iter().take(12) { println!("{p}{n} = {v:?}") }
    if d < max { for c in b.blocks.iter().take(9) { println!("{p}{} {{", c.name); show(c, d + 1, max); println!("{p}}}") } }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let t = std::time::Instant::now();
    let v = Archive::open(&std::fs::read(&a[0])?)?;
    println!("opened in {:?}, {} files", t.elapsed(), v.list().count());
    let q = a.get(1).map(String::as_str).unwrap_or("");
    if let Some(n) = q.strip_prefix('=') {
        if n.ends_with(".blk") { show(&v.blk(n)?, 0, 4) } else { println!("{}", String::from_utf8_lossy(v.read(n).ok_or("missing")?).lines().filter(|l| a.get(2).is_none_or(|f| l.contains(f.as_str()))).take(12).collect::<Vec<_>>().join("\n")) }
    } else { let mut l: Vec<_> = v.list().filter(|n| n.contains(q)).collect(); l.sort(); println!("{:?}", &l[..l.len().min(40)]) }
    Ok(())
}
