//! cargo run --release --example survey -- <War Thunder dir>
//! Parses every vehicle model and every texture directory in an install, and reports what fails.
use dagor::{blk, dxp, grp, model, skeleton};
use std::{collections::{BTreeMap, HashMap}, io::Read, path::{Path, PathBuf}};

fn walk(d: &Path, ext: &str, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() { walk(&p, ext, out) } else if p.to_string_lossy().ends_with(ext) { out.push(p) }
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from(std::env::args().nth(1).ok_or("game dir")?);
    let t = std::time::Instant::now();
    let mut packs = vec![];
    for d in ["content", "content.hq"] { walk(&root.join(d), ".dxp.bin", &mut packs); }
    let mut tex: HashMap<String, Vec<(usize, String, PathBuf)>> = HashMap::new();
    let mut bad_packs = 0;
    for p in &packs {
        let r = (|| -> dagor::Result<_> {
            let mut f = std::fs::File::open(p)?;
            let mut head = vec![0; 16];
            f.read_exact(&mut head)?;
            let n = dxp::directory_len(&head)?;
            (&mut f).take(n as u64 - 16).read_to_end(&mut head)?;
            dxp::directory(&head)
        })();
        match r {
            Ok(v) => for x in v { tex.entry(x.name.clone()).or_default().push((x.width, String::from_utf8_lossy(&x.format).into(), p.clone())) },
            Err(e) => { bad_packs += 1; if bad_packs < 6 { println!("  {}: {e}", p.display()) } }
        }
    }
    println!("textures: {} names in {} packs, {bad_packs} unreadable, {:?}", tex.len(), packs.len(), t.elapsed());

    let desc = blk::parse(&std::fs::read(root.join("content/base/res/dynModelDesc.bin"))?)?;
    let descs: HashMap<&str, &blk::Block> = desc.blocks.iter().map(|b| (b.name.as_str(), b)).collect();
    let mut grps = vec![];
    walk(&root.join("content/base/res/aircrafts"), ".grp", &mut grps);
    grps.push(root.join("content/base/res/heliaircrafts.grp"));
    let (mut ok, mut failed, mut no_node, mut no_tex, mut skinned) = (0, 0, 0, vec![], 0);
    let (mut fmts, mut widths, mut uv_out, mut nodes_seen): (BTreeMap<String, usize>, BTreeMap<usize, usize>, usize, BTreeMap<String, usize>) = Default::default();
    for g in &grps {
        let Ok(data) = std::fs::read(g) else { continue };
        let dir = grp::directory(&data, data.len())?;
        for e in dir.iter().filter(|e| e.class == grp::CLASS_DYN_MODEL && !e.name.ends_with("_dmg") && !e.name.ends_with("_destr") && !e.name.ends_with("_xray")) {
            let Some(sk) = dir.iter().find(|s| s.name == format!("{}_skeleton", e.name)) else { continue };
            let r = (|| -> dagor::Result<_> {
                let nodes = skeleton::parse(&data[sk.offset..sk.offset + sk.size])?;
                let m = model::parse(&data[e.offset..e.offset + e.size], descs.get(e.name.as_str()).copied())?;
                let mut wide = false;
                for rg in &m.lods[0].rigids {
                    if !nodes.iter().any(|n| n.name == rg.node) { no_node += 1 }
                    *nodes_seen.entry(rg.node.clone()).or_default() += 1;
                    for el in &rg.elems { wide |= m.mesh(el)?.uvs.iter().any(|u| u[0] < -0.01 || u[0] > 1.01 || u[1] < -0.01 || u[1] > 1.01); }
                }
                skinned += (m.lods[0].skins > 0) as usize;
                uv_out += wide as usize;
                let body = m.materials.iter().flat_map(|m| m.textures.first().cloned().flatten()).map(|t| t.trim_end_matches('*').to_string()).find(|t| t.starts_with(&e.name) || t.ends_with("_c"));
                Ok(body)
            })();
            match r {
                Ok(body) => { ok += 1; match body.as_ref().and_then(|b| tex.get(b)) {
                    Some(v) => { let b = v.iter().max_by_key(|x| x.0).unwrap(); *fmts.entry(b.1.clone()).or_default() += 1; *widths.entry(b.0).or_default() += 1 }
                    None => no_tex.push(format!("{} ({body:?})", e.name)) } }
                Err(x) => { failed += 1; if failed < 12 { println!("  FAIL {} in {}: {x}", e.name, g.file_name().unwrap().to_string_lossy()) } }
            }
        }
    }
    println!("models ok {ok}, failed {failed}, rigids without node {no_node}, with skins {skinned}, uv outside 0..1 in {uv_out}");
    println!("body texture formats {fmts:?} widths {widths:?}; not found {} e.g. {:?}", no_tex.len(), &no_tex[..no_tex.len().min(6)]);
    let mut n: Vec<_> = nodes_seen.into_iter().collect(); n.sort_by_key(|x| std::cmp::Reverse(x.1));
    println!("common nodes {:?}", n.iter().take(90).map(|x| x.0.as_str()).collect::<Vec<_>>());
    println!("dmg-like {:?}", n.iter().filter(|x| x.0.contains("dmg") || x.0.contains("break")).take(12).map(|x| x.0.as_str()).collect::<Vec<_>>());
    for q in ["f_16a_block_10_c", "f_16a_block_10_n", "a6m5_c", "mig_29n_c"] { println!("{q}: {:?}", tex.get(q).map(|v| v.iter().map(|x| (x.0, x.1.as_str(), x.2.strip_prefix(&root).unwrap().display().to_string())).collect::<Vec<_>>())); }
    println!("total {:?}", t.elapsed());
    Ok(())
}
