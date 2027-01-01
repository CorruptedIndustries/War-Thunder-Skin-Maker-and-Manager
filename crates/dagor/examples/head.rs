//! cargo run --release -p dagor --example head -- <pack.grp> <name>...   the first numbers of a resource, as hex and as floats
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let data = std::fs::read(&a[0])?;
    for e in dagor::grp::directory(&data, data.len())?.iter().filter(|e| a[1..].contains(&e.name)) {
        let d = &data[e.offset..e.offset + e.size];
        // Many start with a mark, then one packed block.
        let mut r = dagor::reader::Reader::new(d);
        let unpacked = if d.len() > 8 && d[7] & 0xc0 != 0 { r.pos = 4; r.packed_block().ok() } else { None };
        let d = unpacked.as_deref().unwrap_or(d);
        println!("{} {:08x} {}", e.name, e.class, e.size);
        for (i, c) in d.chunks_exact(4).take(48).enumerate() { let b = [c[0], c[1], c[2], c[3]]; print!("{:08x} {:<9.3}{}", u32::from_le_bytes(b), f32::from_le_bytes(b), if i % 6 == 5 { "\n" } else { " | " }) }
        println!();
    }
    Ok(())
}
