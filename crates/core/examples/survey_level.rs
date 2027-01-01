//! cargo run --release -p hangar-core --example survey_level -- <War Thunder dir> <radius>
use dagor::{blk, grp, level, model};
use std::{collections::{BTreeMap, HashMap}, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}};
fn walk(d: &Path, out: &mut Vec<PathBuf>) { for e in std::fs::read_dir(d).into_iter().flatten().flatten() { let p = e.path(); if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "grp") { out.push(p) } } }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let root = Path::new(&a[0]);
    let far: f32 = a[1].parse()?;
    let t = std::time::Instant::now();
    let desc: HashMap<String, blk::Block> = blk::parse(&std::fs::read(root.join("content/base/res/riDesc.bin"))?)?.blocks.into_iter().map(|b| (b.name.clone(), b)).collect();
    println!("{} descriptions {:?}", desc.len(), t.elapsed());
    let mut packs = vec![]; walk(&root.join("content/base/res"), &mut packs);
    let mut places = HashMap::new();
    for p in &packs { for e in dir(p)? { if e.class == grp::CLASS_STATIC { places.entry(e.name.clone()).or_insert((p.clone(), e)); } } }
    println!("{} models {:?}", places.len(), t.elapsed());
    let file = std::fs::read(root.join("levels/hangar_field_premium.bin"))?;
    let rig = level::blocks(&file)?.into_iter().find(|b| b.0 == "RIGz").unwrap().1;
    let at = [379.2f32, 30., 588.8];
    let (mut total, mut classes) = (0usize, BTreeMap::<String, (usize, String)>::new());
    let mut rows = Vec::new();
    for l in level::placed(rig)? { for p in l.pools {
        let mut d: Vec<f32> = p.places.iter().map(|m| (0..3).map(|k| (m[9 + k] - at[k]).powi(2)).sum::<f32>().sqrt()).filter(|d| *d < far).collect();
        if d.is_empty() { continue }
        d.sort_by(f32::total_cmp);
        let Some((pack, e)) = places.get(&p.name) else { println!("missing {}", p.name); continue };
        let mut f = std::fs::File::open(pack)?; f.seek(SeekFrom::Start(e.offset as u64))?; let mut raw = vec![0; e.size]; f.read_exact(&mut raw)?;
        let m = match model::parse_static(&raw, desc.get(&p.name)) { Ok(m) => m, Err(x) => { println!("{}: {x}", p.name); continue } };
        let faces: Vec<usize> = m.lods.iter().map(|l| l.rigids[0].elems.iter().map(|e| e.faces).sum()).collect();
        let size = (0..3).map(|k| (m.bbox[1][k] - m.bbox[0][k]).powi(2)).sum::<f32>().sqrt();
        let mut use_ = vec![0usize; faces.len()]; let mut gone = 0;
        for x in &d { let see = (x - 14.).max(0.); match m.lods.iter().position(|l| see < l.range) { Some(i) if size / see.max(1.) > 0.004 => use_[i] += 1, _ => gone += 1 } }
        let tris: usize = use_.iter().zip(&faces).map(|(n, f)| n * f).sum();
        total += tris;
        for (i, l) in m.lods.iter().enumerate() { if use_[i] > 0 { for e in &l.rigids[0].elems { let c = m.materials.get(e.material).map(|m| m.class.clone()).unwrap_or_default(); let v = classes.entry(c).or_insert((0, p.name.clone())); v.0 += e.faces * use_[i]; } } }
        rows.push((tris, format!("{:9} {:5}x {:44} near {:5.0} size {:5.1} faces {:?} ranges {:?} use {:?} gone {gone}", tris, d.len(), p.name, d[0], size, faces, m.lods.iter().map(|l| l.range as i32).collect::<Vec<_>>(), use_)));
    } }
    rows.sort_by(|a, b| b.0.cmp(&a.0));
    println!("{} kinds, {total} triangles, {:?}", rows.len(), t.elapsed());
    for r in rows.iter().take(60) { println!("{}", r.1) }
    let mut c: Vec<_> = classes.into_iter().collect(); c.sort_by(|a, b| b.1.0.cmp(&a.1.0));
    for (n, (f, e)) in c { println!("{f:9} {n:44} {e}") }
    Ok(())
}
fn dir(p: &Path) -> Result<Vec<grp::Entry>, Box<dyn std::error::Error>> {
    let mut f = std::fs::File::open(p)?; let len = f.metadata()?.len() as usize; let mut head = vec![0; 16]; f.read_exact(&mut head)?;
    let n = grp::directory_len(&head)?; f.take(n as u64 - 16).read_to_end(&mut head)?; Ok(grp::directory(&head, len)?)
}
