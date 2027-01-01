//! cargo run --release -p hangar-core --example hangar -- <War Thunder dir> <data dir> [vehicle] [hangar]
//! Loads the game's hangar the way the page does, and prints how long it takes and what is in it.
use hangar_core::{api::{Api, Reply}, live::Live};
use serde_json::{json, Value};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let (vehicle, hangar) = (a.get(2).cloned().unwrap_or("f-4ej".into()), a.get(3).cloned().unwrap_or("hangar".into()));
    let api = Api::with(a[1].as_ref(), Live::new(a[1].as_ref()))?;
    api.call("set_game", &json!({ "path": a[0] }), &[])?;
    let bytes = |n: &str, v: Value| -> Result<Vec<u8>, Box<dyn std::error::Error>> { let t = std::time::Instant::now(); let r = match api.call(n, &v, &[])? { Reply::Bytes(b) => b, Reply::Json(j) => j.to_string().into_bytes() }; println!("{n}: {} bytes in {:?}", r.len(), t.elapsed()); Ok(r) };
    let head = |b: &[u8]| -> Value { serde_json::from_slice(&b[4..4 + u32::from_le_bytes(b[..4].try_into().unwrap()) as usize]).unwrap() };
    let s = bytes("stand", json!({ "hangar": hangar }))?;
    println!("{}", String::from_utf8_lossy(&s));
    let l = head(&bytes("level", json!({ "hangar": hangar, "radius": 700. }))?);
    bytes("level", json!({ "hangar": hangar, "radius": 700. }))?;
    let g = l["groups"].as_array().unwrap();
    println!("{} groups, {} things, {} near, {} lamps ({} by day), missing {}", g.len(), g.iter().map(|g| g["count"].as_u64().unwrap()).sum::<u64>(), g.iter().filter(|g| g["near"] == true).count(), l["lamps"].as_array().unwrap().len(), l["lamps"].as_array().unwrap().iter().filter(|l| l["night"] == false).count(), l["missing"]);
    println!("{}", l["lamps"][0]);
    let cb = bytes("carts", json!({ "vehicle": vehicle, "front": 9. }))?;
    let c = head(&cb);
    let start = 4 + u32::from_le_bytes(cb[..4].try_into().unwrap()) as usize;
    for g in c["groups"].as_array().unwrap() { let at = start + g["at"].as_u64().unwrap() as usize * 4; let f = |i: usize| f32::from_le_bytes(cb[at + i * 4..at + i * 4 + 4].try_into().unwrap()); println!("  {} x{} {} [{:.2} {:.2} {:.2}]", g["name"], g["count"], g["hide"], f(9), f(10), f(11)); }
    println!("inner {} outer {} missing {}", c["inner"], c["outer"], c["missing"]);
    let items: Vec<Value> = g.iter().map(|g| json!([g["name"], g["detail"]])).collect();
    let mut size = 0;
    let t = std::time::Instant::now();
    for i in items.chunks(48) { let b = match api.call("things", &json!({ "items": i }), &[])? { Reply::Bytes(b) => b, _ => vec![] }; size += b.len(); for t in head(&b).as_array().unwrap() { if t["sets"].as_array().unwrap().is_empty() { println!("empty {}", t["name"]) } } }
    println!("all {} models: {} MB in {:?}", items.len(), size >> 20, t.elapsed());
    Ok(())
}
