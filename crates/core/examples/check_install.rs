//! cargo run --release -p hangar-core --example check_install -- <data dir>
//! Read-only pass over the real install: is every vehicle paintable, and how long does each step take?
use hangar_core::{api::{Api, Reply}, game, textures::Index};
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::PathBuf, time::Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let api = Api::new(&PathBuf::from(std::env::args().nth(1).ok_or("data dir")?))?;
    let j = |n: &str, a: Value| match api.call(n, &a, &[]) { Ok(Reply::Json(v)) => v, Ok(_) => json!(null), Err(e) => json!(format!("ERROR {e}")) };
    let t = Instant::now();
    let v = j("vehicles", json!({}));
    let list = v.as_array().ok_or(v.to_string())?.clone();
    println!("{} vehicles in {:?}", list.len(), t.elapsed());
    let mut nations: BTreeMap<&str, usize> = BTreeMap::new();
    for x in &list { *nations.entry(x["nation"].as_str().unwrap()).or_default() += 1 }
    println!("{nations:?}");
    for x in list.iter().filter(|x| ["f_16a_block_10", "mig_29n", "fa_18d_late_malaysia", "a6m5"].contains(&x["id"].as_str().unwrap())) { println!("  {x}") }

    let t = Instant::now();
    let index = Index::build(&game::discover()[0], true);
    println!("{} textures indexed in {:?}", index.len(), t.elapsed());
    // Every texture that takes a special path must decode; so must a spread of the ordinary ones.
    let t = Instant::now();
    let (mut special, mut plain, mut failed) = (0, 0, vec![]);
    for (i, n) in index.names().enumerate() {
        let (f, flags) = index.format_of(n).unwrap();
        let odd = flags & 0x20000 != 0 || f[3] == 0;
        if !(odd && special < 400 || i % 400 == 0) { continue }
        if odd { special += 1 } else { plain += 1 }
        if let Err(e) = index.read(n) { failed.push(format!("{n} {f:?}: {e}")) }
    }
    println!("decoded {special} special and {plain} ordinary textures in {:?}, failed {}: {:#?}", t.elapsed(), failed.len(), &failed[..failed.len().min(8)]);
    if let Some(out) = std::env::args().nth(2) { for n in ["i_15_china_a"] { std::fs::write(format!("{out}/{n}.raw"), index.read(n)?)?; } }

    let t = Instant::now();
    let (mut bytes, mut sets, mut none, mut missing) = (0, 0, vec![], vec![]);
    let mut formats: BTreeMap<String, usize> = BTreeMap::new();
    let mut sizes: BTreeMap<usize, usize> = BTreeMap::new();
    // Every sixth vehicle keeps this under a minute; the survey example covers all models.
    for x in list.iter().step_by(6) {
        let Ok(Reply::Bytes(b)) = api.call("mesh", &json!({ "model": x["model"] }), &[]) else { none.push(x["id"].to_string()); continue };
        bytes += b.len();
        let n = u32::from_le_bytes(b[..4].try_into()?) as usize;
        let h: Value = serde_json::from_slice(&b[4..4 + n])?;
        let mut body = false;
        for s in h["sets"].as_array().unwrap() {
            sets += 1;
            let tex = s["texture"].as_str().unwrap();
            if tex.is_empty() { continue }
            match index.format_of(tex) {
                Some((f, flags)) => { body = true; *formats.entry(format!("{} {}", String::from_utf8_lossy(&f).escape_debug(), if flags & 0x20000 != 0 { "paired" } else { "" })).or_default() += 1; *sizes.entry(index.size_of(tex).unwrap().0).or_default() += 1 }
                None => missing.push(tex.to_string()),
            }
        }
        if !body { none.push(x["id"].to_string()) }
    }
    println!("meshes {} MB, {sets} sets, {:?}\nformats {formats:?}\nsizes {sizes:?}\nvehicles with nothing to paint: {none:?}\nmissing textures {}: {:?}", bytes >> 20, t.elapsed(), missing.len(), &missing[..missing.len().min(12)]);
    let t = Instant::now();
    let s = j("skins", json!({}));
    let s = s.as_array().unwrap();
    println!("{} skins, {:.1} GB, blocked {}, with photo {}, {:?}", s.len(), s.iter().map(|x| x["bytes"].as_f64().unwrap()).sum::<f64>() / 1e9, s.iter().filter(|x| !x["blocked"].is_null()).count(), s.iter().filter(|x| !x["photo"].is_null()).count(), t.elapsed());
    let (mut maps, mut bad) = (0, vec![]);
    for x in s { for v in x["vehicles"].as_array().unwrap() { match j("skin_map", json!({ "id": x["id"], "vehicle": v })) { Value::Array(a) if !a.is_empty() => maps += 1, r => bad.push(format!("{} {v} {r}", x["id"])) } } }
    println!("texture maps read {maps}, empty or failed {}: {:#?}", bad.len(), &bad[..bad.len().min(8)]);
    Ok(())
}
