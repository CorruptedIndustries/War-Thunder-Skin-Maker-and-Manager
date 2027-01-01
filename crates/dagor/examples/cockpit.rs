//! cargo run --release -p dagor --example cockpit -- <War Thunder dir> <model>...   what a cockpit draws: faces by material and texture, with the nodes
//! With a texture's name after `=` instead of a model: every model that uses it, inside and outside.
use dagor::{blk::{self, Value}, grp, model};
use std::{collections::BTreeMap, path::{Path, PathBuf}};
fn walk(d: &Path, out: &mut Vec<PathBuf>) { for e in std::fs::read_dir(d).into_iter().flatten().flatten() { let p = e.path(); if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "grp") { out.push(p) } } }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let root = Path::new(&a[0]);
    for res in ["content/base/res", "content.hq/pkg_cockpits/res"] {
        let desc = blk::parse(&std::fs::read(root.join(res).join("dynModelDesc.bin"))?)?;
        for q in a[1..].iter().filter_map(|q| q.strip_prefix('=')) {
            let users: Vec<&str> = desc.blocks.iter().filter(|b| b.block("tex").is_some_and(|t| t.params.iter().any(|(_, v)| matches!(v, Value::Str(s) if s.trim_end_matches('*') == q)))).map(|b| b.name.as_str()).collect();
            println!("{res}: {q} is used by {} of {} models: {}", users.len(), desc.blocks.len(), users.join(" "));
        }
        if !a[1..].iter().any(|m| !m.starts_with('=') && desc.block(m).is_some()) { continue }
        let mut packs = vec![];
        walk(&root.join(res), &mut packs);
        for p in packs {
            let data = std::fs::read(&p)?;
            let Ok(dir) = grp::directory(&data, data.len()) else { continue };
            for e in dir.iter().filter(|e| e.class == grp::CLASS_DYN_MODEL && a[1..].contains(&e.name)) {
                let m = model::parse(&data[e.offset..e.offset + e.size], desc.block(&e.name))?;
                println!("== {} {} levels {:?} box {:?} bending parts {:?}", e.name, p.strip_prefix(root)?.display(), m.lods.iter().map(|l| l.range).collect::<Vec<_>>(), m.bbox, m.lods.iter().map(|l| l.skins).collect::<Vec<_>>());
                let mut by: BTreeMap<usize, (usize, Vec<&str>)> = BTreeMap::new();
                for r in &m.lods[0].rigids { for x in &r.elems { let b = by.entry(x.material).or_default(); b.0 += x.faces; if !b.1.contains(&r.node.as_str()) { b.1.push(&r.node) } } }
                for (i, (faces, nodes)) in by {
                    let t = m.materials.get(i).cloned().unwrap_or_default();
                    println!("{i:3} {:30} {faces:7} faces {:?}\n      {}\n      {} nodes: {}", t.class, t.textures.iter().flatten().collect::<Vec<_>>(), t.params.replace("\r\n", "; ").replace('\n', "; "), nodes.len(), nodes.iter().take(14).copied().collect::<Vec<_>>().join(" "));
                }
            }
        }
    }
    Ok(())
}
