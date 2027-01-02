//! cargo run --release -p hangar-core --example tanks -- <War Thunder dir> <data dir>
//! Every ground vehicle in the catalogue, reading only: does its model come through, is there something to paint, does it stand on something, and are its textures there?
use hangar_core::{api::{Api, Reply}, live::Live, textures::Index};
use rayon::prelude::*;
use serde_json::{json, Value};
use std::{collections::{BTreeMap, BTreeSet}, time::Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let api = Api::with(a[1].as_ref(), Live::new(a[1].as_ref()))?;
    let t = Instant::now();
    let Reply::Json(all) = api.call("vehicles", &json!({}), &[])? else { return Err("no list".into()) };
    let tanks: Vec<&Value> = all.as_array().ok_or("no list")?.iter().filter(|v| v["kind"] == "army").collect();
    println!("{} tanks of {} vehicles in {:?}", tanks.len(), all.as_array().unwrap().len(), t.elapsed());
    let index = Index::build(a[0].as_ref(), true);
    let t = Instant::now();
    let seen: Vec<(String, Vec<String>, BTreeSet<String>, BTreeSet<String>, [f64; 3])> = tanks.par_iter().map(|v| {
        let id = v["id"].as_str().unwrap_or_default().to_string();
        let (mut wrong, mut textures, mut camos) = (Vec::new(), BTreeSet::new(), BTreeSet::new());
        let b = match api.call("mesh", &json!({ "model": v["model"], "vehicle": id }), &[]) { Ok(Reply::Bytes(b)) => b, Ok(_) => return (id, vec!["no mesh".into()], textures, camos, [0.; 3]), Err(e) => return (id, vec![e.to_string()], textures, camos, [0.; 3]) };
        let n = u32::from_le_bytes(b[..4].try_into().unwrap()) as usize;
        let h: Value = serde_json::from_slice(&b[4..4 + n]).unwrap();
        let text = |s: &Value, k: &str| s[k].as_str().unwrap_or_default().to_string();
        let (mut paint, mut feet) = (false, false);
        for s in h["sets"].as_array().unwrap() {
            let camo = text(s, "camo");
            if camo.contains("camo") { paint = true; camos.insert(camo.clone()); }
            for k in ["texture", "normal", "camo", "ao"] { let t = text(s, k); if !t.is_empty() { textures.insert(t); } }
            for p in s["parts"].as_array().unwrap() { let node = text(p, "node"); feet |= p["hidden"] != true && ["track_l", "track_r", "wheel_"].iter().any(|w| node.starts_with(w)); }
        }
        let size: [f64; 3] = std::array::from_fn(|k| h["max"][k].as_f64().unwrap_or(0.) - h["min"][k].as_f64().unwrap_or(0.));
        if h["tank"] != true { wrong.push("not seen as a tank".into()) }
        if !paint { wrong.push("nothing wears camouflage".into()) }
        if !feet { wrong.push("no tracks and no wheels".into()) }
        if size[0] < 2. || size[0] > 30. || size[1] < 1. || size[1] > 13. || size[2] < 1. || size[2] > 9. { wrong.push(format!("size {:.1} x {:.1} x {:.1}", size[0], size[2], size[1])) }
        (id, wrong, textures, camos, size)
    }).collect();
    println!("read in {:?}", t.elapsed());
    let mut by: BTreeMap<String, Vec<&str>> = BTreeMap::new();
    for (id, wrong, ..) in &seen { for w in wrong { by.entry(w.split(" 0").next().unwrap().to_string()).or_default().push(id) } }
    for (w, ids) in &by { println!("  {:4} {w}: {:?}", ids.len(), &ids[..ids.len().min(8)]) }
    let textures: BTreeSet<&String> = seen.iter().flat_map(|s| &s.2).collect();
    let missing: Vec<_> = textures.iter().filter(|t| !index.contains(t)).collect();
    let camos: BTreeSet<&String> = seen.iter().flat_map(|s| &s.3).collect();
    // A skin can only bring a camouflage along that fits into a `.dds` as it is.
    let odd: Vec<_> = camos.iter().filter(|c| index.format_of(c).is_none_or(|(f, _)| !matches!(&f, b"DXT1" | b"DXT5"))).collect();
    println!("{} textures, missing {}: {:?}\n{} camouflages, not to be brought along {}: {:?}", textures.len(), missing.len(), &missing[..missing.len().min(8)], camos.len(), odd.len(), odd);
    println!("{}", if by.is_empty() && missing.is_empty() && odd.is_empty() { "ALL PASS" } else { "SEE ABOVE" });
    Ok(())
}
