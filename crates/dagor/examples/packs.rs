//! cargo run --release -p dagor --example packs -- <War Thunder dir> <name part>...   which packs hold a resource, and what kind it is
use dagor::grp;
use std::{io::Read, path::{Path, PathBuf}};
fn walk(d: &Path, out: &mut Vec<PathBuf>) { for e in std::fs::read_dir(d).into_iter().flatten().flatten() { let p = e.path(); if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "grp") { out.push(p) } } }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let mut packs = vec![];
    for d in ["content", "content.hq"] { walk(&Path::new(&a[0]).join(d), &mut packs) }
    let (t, mut n) = (std::time::Instant::now(), 0);
    for p in &packs {
        let mut f = std::fs::File::open(p)?;
        let len = f.metadata()?.len() as usize;
        let mut head = vec![0; 16];
        f.read_exact(&mut head)?;
        let size = grp::directory_len(&head)?;
        f.take(size as u64 - 16).read_to_end(&mut head)?;
        for e in grp::directory(&head, len)? {
            n += 1;
            if a[1..].iter().any(|q| e.name.contains(q.as_str())) { println!("{:08x} {:9} {} {}", e.class, e.size, e.name, p.strip_prefix(&a[0]).unwrap_or(p).display()) }
        }
    }
    println!("{n} resources in {} packs, {:?}", packs.len(), t.elapsed());
    Ok(())
}
