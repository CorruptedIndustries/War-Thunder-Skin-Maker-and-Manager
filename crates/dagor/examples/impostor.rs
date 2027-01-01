//! cargo run --release -p dagor --example impostor -- <War Thunder dir> <name>   what the game keeps about a tree's flat pictures
use dagor::{blk, grp, reader::Reader};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let data = std::fs::read(std::path::Path::new(&a[0]).join("content/base/res/gameobjects.grp"))?;
    let dir = grp::directory(&data, data.len())?;
    let e = dir.iter().find(|e| e.name == "impostor_data").ok_or("none")?;
    let d = &data[e.offset..e.offset + e.size];
    let raw = Reader::new(d).packed_block()?;
    std::fs::write("research/out/imp.raw", &raw[4..])?;
    let b = blk::parse_frozen(&raw[4..], &|_| true)?;
    println!("{} blocks", b.blocks.len());
    println!("{:#?}", b.block(&a[1]).map(|b| &b.params));
    Ok(())
}
