//! cargo run --release -p hangar-core --example compact_plan
//! Read-only pass over the real install: how much could be saved in the skins, and how long does looking take?
use hangar_core::{compact::{Compact, Plan}, game, skins};
use std::{collections::BTreeMap, time::Instant};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = game::discover().into_iter().next().ok_or("no game found")?.join("UserSkins");
    let gb = |b: u64| format!("{:.2} GB", b as f64 / (1u64 << 30) as f64);
    let t = Instant::now();
    let all = skins::scan(&root);
    println!("{} skins, {} in {:?}, {} that are never touched", all.len(), gb(all.iter().map(|s| s.bytes).sum()), t.elapsed(), all.iter().filter(|s| s.blocked.is_some()).count());
    let mut kinds: BTreeMap<String, (usize, u64)> = BTreeMap::new();
    for f in all.iter().flat_map(|s| &s.files) { let k = kinds.entry(f.name.rsplit_once('.').map_or("", |x| x.1).to_lowercase()).or_default(); k.0 += 1; k.1 += f.bytes; }
    for (k, (n, b)) in kinds.iter().filter(|(_, v)| v.1 > 50 << 20) { println!("  .{k}: {n} files, {}", gb(*b)); }

    let c = Compact::default();
    let t = Instant::now();
    let p = c.plan(&root, None, 1)?;
    println!("planned in {:?}", t.elapsed());
    let t = Instant::now();
    let again = c.plan(&root, None, 2)?;
    println!("again in {:?}, {} skins", t.elapsed(), again.skins.len());
    let sum = |f: fn(&hangar_core::compact::Saving) -> u64| gb(p.skins.iter().map(f).sum());
    let count = |p: &Plan, f: fn(&hangar_core::compact::Saving) -> usize| p.skins.iter().map(f).sum::<usize>();
    println!("as they are {}, above 4096 {} more, leftovers {} more; {} skins", sum(|s| s.saves), sum(|s| s.large), sum(|s| s.spare), p.skins.len());
    println!("{} textures with an empty alpha channel, {} uncompressed, {} above 4096, {} leftovers", count(&p, |s| s.solid), count(&p, |s| s.plain), count(&p, |s| s.wide), count(&p, |s| s.files.len()));
    println!("{} files share their data with others and stay: {}", p.linked_files, gb(p.linked));
    for s in p.skins.iter().take(8) { println!("  {:>6} MB of {:>5}  {}", s.saves >> 20, s.bytes >> 20, s.id); }
    Ok(())
}
