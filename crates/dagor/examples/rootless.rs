//! cargo run --release -p dagor --example rootless -- <War Thunder dir>   parts of models whose node the skeleton does not have: outside and cockpits
use dagor::{blk, grp, model, skeleton};
use std::{collections::{BTreeMap, HashSet}, path::{Path, PathBuf}};
fn walk(d: &Path, out: &mut Vec<PathBuf>) { for e in std::fs::read_dir(d).into_iter().flatten().flatten() { let p = e.path(); if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "grp") { out.push(p) } } }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from(std::env::args().nth(1).ok_or("the game's folder")?);
    for (what, res, dir) in [("outside", "content/base/res", "aircrafts"), ("cockpits", "content.hq/pkg_cockpits/res", "pkg_cockpits_aircrafts")] {
        let desc = blk::parse(&std::fs::read(root.join(res).join("dynModelDesc.bin"))?)?;
        let desc: std::collections::HashMap<&str, &blk::Block> = desc.blocks.iter().map(|b| (b.name.as_str(), b)).collect();
        let mut packs = vec![]; walk(&root.join(res).join(dir), &mut packs); packs.sort();
        let (mut models, mut with, mut names, mut roots, mut worst) = (0, 0, BTreeMap::<String, usize>::new(), BTreeMap::<String, usize>::new(), vec![]);
        for p in packs.iter().step_by(5) {
            let data = std::fs::read(p)?; let Ok(dir) = grp::directory(&data, data.len()) else { continue };
            for e in dir.iter().filter(|e| e.class == grp::CLASS_DYN_MODEL && !e.name.contains("xray")) {
                let Some(s) = dir.iter().find(|s| s.name == format!("{}_skeleton", e.name)) else { continue };
                let (Ok(m), Ok(nodes)) = (model::parse(&data[e.offset..e.offset + e.size], desc.get(e.name.as_str()).copied()), skeleton::parse(&data[s.offset..s.offset + s.size])) else { continue };
                models += 1; *roots.entry(format!("{:?}", nodes.first().map(|n| n.name.as_str()))).or_default() += 1;
                let have: HashSet<&str> = nodes.iter().map(|n| n.name.as_str()).collect();
                let lost: usize = m.lods.first().map(|l| l.rigids.iter().filter(|r| !have.contains(r.node.as_str())).map(|r| { let f: usize = r.elems.iter().map(|x| x.faces).sum(); *names.entry(r.node.clone()).or_default() += f; f }).sum()).unwrap_or(0);
                if lost > 0 { with += 1; worst.push((lost, e.name.clone())) }
            }
        }
        worst.sort_by(|a, b| b.cmp(a));
        println!("{what}: {models} models looked at, {with} with such parts; by node {names:?}; first node of the skeleton {roots:?}; most: {:?}", &worst[..worst.len().min(6)]);
    }
    Ok(())
}
