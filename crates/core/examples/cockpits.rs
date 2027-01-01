//! cargo run --release -p hangar-core --example cockpits -- <War Thunder dir> [list]   for which vehicles the cockpit can be shown and painted
use dagor::{blk::{self, Block, Value}, vromfs::Archive};
use hangar_core::catalog;
use std::{collections::{BTreeMap, HashMap}, path::{Path, PathBuf}};
fn walk(d: &Path, out: &mut Vec<PathBuf>) { for e in std::fs::read_dir(d).into_iter().flatten().flatten() { let p = e.path(); if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "grp") { out.push(p) } } }
fn textures(b: &Block) -> Vec<String> { b.block("tex").map(|t| t.params.iter().filter_map(|(_, v)| if let Value::Str(s) = v { Some(s.trim_end_matches('*').to_string()) } else { None }).collect()).unwrap_or_default() }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let root = Path::new(&a[0]);
    let list = catalog::load(root, "English")?;
    let aces = Archive::open(&std::fs::read(root.join("aces.vromfs.bin"))?)?;
    let (mut desc, mut packs, mut here) = (HashMap::new(), vec![], HashMap::new());
    for res in ["content/base/res", "content.hq/pkg_cockpits/res"] {
        for b in blk::parse(&std::fs::read(root.join(res).join("dynModelDesc.bin"))?)?.blocks { desc.insert(b.name.clone(), b); }
        walk(&root.join(res), &mut packs);
    }
    for p in &packs { for e in hangar_core::mesh::pack_directory(p).unwrap_or_default() { here.entry(e.name).or_insert_with(|| p.clone()); } }
    let mut tally: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut params: BTreeMap<String, usize> = BTreeMap::new();
    for v in &list {
        let fm = aces.blk(&format!("gamedata/flightmodels/{}.blk", v.id))?;
        let c = fm.block("cockpit");
        for (n, x) in c.map(|c| c.params.as_slice()).unwrap_or_default() { if matches!(x, Value::Str(_)) { *params.entry(format!("{n} {x:?}")).or_default() += 1 } }
        let head = c.and_then(|c| c.get("headPos")).is_some();
        let name = format!("{}_cockpit", v.model);
        let (model, bones) = (here.contains_key(&name), here.contains_key(&format!("{name}_skeleton")));
        let d = desc.get(&name);
        let glass = d.is_some_and(|d| textures(d).iter().any(|t| t == "empty_glass"));
        let any_glass = d.and_then(|d| d.block("matR")).is_some_and(|m| m.blocks.iter().any(|m| m.str("cls") == Some("dynamic_masked_glass_chrome")));
        tally.entry(format!("{} head {head} model {model} skeleton {bones} described {} empty_glass {glass} textured glass {any_glass}", v.kind, d.is_some())).or_default().push(v.id.clone());
        if a.get(1).is_some_and(|l| l == "list") { println!("{}\t{}\t{head}\t{model}\t{glass}\t{any_glass}", v.id, v.model) }
    }
    for (k, v) in &tally { println!("{:5} {k}   e.g. {}", v.len(), v.iter().take(8).cloned().collect::<Vec<_>>().join(" ")) }
    println!("texts in the cockpit block: {:?}", params.iter().take(30).collect::<Vec<_>>());
    Ok(())
}
