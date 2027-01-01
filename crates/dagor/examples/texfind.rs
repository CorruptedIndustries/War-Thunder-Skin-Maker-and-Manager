//! cargo run --release --example texfind -- <War Thunder dir> <substring>...
use dagor::dxp;
use std::{io::Read, path::{Path, PathBuf}};
fn walk(d: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() { walk(&p, out) } else if p.to_string_lossy().ends_with(".dxp.bin") { out.push(p) }
    }
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let mut packs = vec![];
    for d in ["content", "content.hq"] { walk(&Path::new(&a[0]).join(d), &mut packs); }
    for p in packs {
        let mut f = std::fs::File::open(&p)?;
        let mut head = vec![0; 16];
        f.read_exact(&mut head)?;
        let n = dxp::directory_len(&head)?;
        (&mut f).take(n as u64 - 16).read_to_end(&mut head)?;
        for t in dxp::directory(&head)? {
            if a[1..].iter().any(|q| t.name.contains(q.as_str())) {
                println!("{:44} {} {}x{} lev {} hq {} flags {:#x} mem {} size {}  {}", t.name, String::from_utf8_lossy(&t.format), t.width, t.height, t.levels, t.hq_levels, t.flags, t.mem_size, t.size, p.strip_prefix(&a[0])?.display());
            }
        }
    }
    Ok(())
}
