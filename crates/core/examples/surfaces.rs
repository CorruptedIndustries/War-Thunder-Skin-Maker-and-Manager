//! cargo run --release -p hangar-core --example surfaces -- <War Thunder dir> <out dir> <size> <texture name>...   writes ground textures as DDS files
use hangar_core::textures::Index;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let index = Index::build(std::path::Path::new(&a[0]), true);
    let size: usize = a[2].parse()?;
    for name in &a[3..] {
        let b = match index.chain(name, size) { Ok(b) => b, Err(e) => { println!("{name}: {e}"); continue } };
        let u = |at: usize| u32::from_le_bytes(b[at..at + 4].try_into().unwrap());
        let (w, h, format) = (u(0), u(4), &b[8..12]);
        println!("{name}: {w}x{h} {} levels {} full {:?}", String::from_utf8_lossy(format), u(12), index.size_of(name));
        if format == b"RGBA" { std::fs::write(format!("{}/{name}.rgba", a[1]), &b[16..])?; continue }
        let len = w.div_ceil(4) * h.div_ceil(4) * if matches!(format, b"DXT1" | b"ATI1" | b"BC4 ") { 8 } else { 16 };
        let mut d = vec![0u8; 128];
        let mut put = |at: usize, v: u32| d[at..at + 4].copy_from_slice(&v.to_le_bytes());
        for (at, v) in [(4, 124), (8, 0x81007), (12, h), (16, w), (20, len), (28, 1), (76, 32), (80, 4), (108, 0x1000)] { put(at, v) }
        d[..4].copy_from_slice(b"DDS ");
        d[84..88].copy_from_slice(match format { b"BC7 " => b"DX10", f => f });
        if format == b"BC7 " { for v in [98u32, 3, 0, 1, 0] { d.extend(v.to_le_bytes()) } }
        d.extend(&b[16..16 + len as usize]);
        std::fs::write(format!("{}/{name}.dds", a[1]), d)?;
    }
    Ok(())
}
