//! cargo run --release -p dagor --example blkgrep -- <archive> <text> [name filter]   finds a text in names and values of every settings file
use dagor::{blk::{Block, Value}, vromfs::Archive};
fn walk(b: &Block, path: &str, q: &str, out: &mut Vec<String>) {
    for (n, v) in &b.params { if n.to_lowercase().contains(q) || matches!(v, Value::Str(s) if s.to_lowercase().contains(q)) { out.push(format!("{path}{n} = {v:?}")) } }
    for c in &b.blocks { let p = format!("{path}{}/", c.name); if c.name.to_lowercase().contains(q) { out.push(p.clone()) } walk(c, &p, q, out) }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let v = Archive::open(&std::fs::read(&a[0])?)?;
    let q = a[1].to_lowercase();
    let mut names: Vec<_> = v.list().filter(|n| a.get(2).is_none_or(|f| n.contains(f.as_str()))).map(str::to_string).collect();
    names.sort();
    for n in names {
        let mut out = Vec::new();
        if n.ends_with(".blk") { if let Ok(b) = v.blk(&n) { walk(&b, "", &q, &mut out) } }
        else if let Some(d) = v.read(&n) { if String::from_utf8_lossy(d).to_lowercase().contains(&q) { out.push("(text)".into()) } }
        if !out.is_empty() { println!("{n}: {} e.g. {}", out.len(), out[..out.len().min(3)].join(" | ")) }
    }
    Ok(())
}
