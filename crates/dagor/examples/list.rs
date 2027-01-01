//! cargo run --release --example list -- <pack.grp> [filter]
//! What a pack holds: class, size and name of every resource.
use dagor::grp;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    let data = std::fs::read(&a[1])?;
    let want = a.get(2).map(String::as_str).unwrap_or_default();
    for e in grp::directory(&data, data.len())?.iter().filter(|e| e.name.contains(want)) {
        println!("{:08x} {:>9} {}", e.class, e.size, e.name);
    }
    Ok(())
}
