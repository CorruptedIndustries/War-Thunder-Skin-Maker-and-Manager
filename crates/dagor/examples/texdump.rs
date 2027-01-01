//! cargo run --release --example texdump -- <pack.dxp.bin> <full texture name> <out.dds>
use dagor::dxp;
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let d = std::fs::read(&a[0])?;
    let t = dxp::directory(&d)?.into_iter().find(|t| t.name == a[1]).ok_or("not in pack")?;
    let px = t.top_level(&d[t.offset..t.offset + t.size])?;
    let mut h = vec![0u8; 128];
    let mut put = |at: usize, v: u32| h[at..at + 4].copy_from_slice(&v.to_le_bytes());
    for (at, v) in [(4, 124), (8, 0x81007), (12, t.height as u32), (16, t.width as u32), (20, px.len() as u32), (28, 1), (76, 32), (80, 4), (108, 0x1000)] { put(at, v) }
    h[..4].copy_from_slice(b"DDS ");
    h[84..88].copy_from_slice(&t.format);
    h.extend(px);
    Ok(std::fs::write(&a[2], h)?)
}
