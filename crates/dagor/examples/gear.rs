//! cargo run --release --example gear -- <War Thunder dir> [model]
//! Reads every vehicle's clip and compares it with the model's resting skeleton, which it has to pass through.
use dagor::{anim, grp, skeleton};
use std::{collections::HashMap, path::Path};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().collect();
    let res = Path::new(&a[1]).join("content/base/res");
    let mut packs: Vec<_> = std::fs::read_dir(res.join("aircrafts"))?.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "grp")).collect();
    packs.push(res.join("heliaircrafts.grp"));
    let (mut read, mut failed, mut geared, mut none) = (0, 0, 0, Vec::new());
    let mut off: Vec<(usize, usize, String)> = Vec::new();
    for p in packs {
        if let Some(m) = a.get(2) { let d = std::fs::read(&p)?; if !grp::directory(&d, d.len())?.iter().any(|e| e.name == *m) { continue } }
        let data = std::fs::read(&p)?;
        let dir: HashMap<String, grp::Entry> = grp::directory(&data, data.len())?.into_iter().map(|e| (e.name.clone(), e)).collect();
        for (name, e) in dir.iter().filter(|(n, e)| e.class == grp::CLASS_ANIMATION && a.get(2).is_none_or(|m| n.strip_suffix("_anim") == Some(m))) {
            let Some(model) = name.strip_suffix("_anim") else { continue };
            let Some(sk) = dir.get(&format!("{model}_skeleton")) else { continue };
            let nodes = skeleton::parse(&data[sk.offset..sk.offset + sk.size])?;
            let clip = match anim::parse(&data[e.offset..e.offset + e.size]) { Ok(c) => c, Err(x) => { failed += 1; println!("{name}: {x}"); continue } };
            read += 1;
            let (mut same, mut all, mut gear) = (0, 0, 0);
            for n in &nodes {
                let Some(t) = clip.track(&n.name) else { continue };
                all += 1;
                let far = |at: f32| -> f32 { clip.sample(t, at).map_or(f32::MAX, |p| p.matrix().iter().zip(&n.local).map(|(a, b)| (a - b).abs()).fold(0., f32::max)) };
                let (s, e) = (far(0.), far(1.));
                // Some rest with everything at the start of the clip, some in the middle (rudders).
                if s.min(e).min(far(0.5)) < 0.02 { same += 1 } else if a.len() > 2 { println!("  {:24} start {s:.3} end {e:.3} middle {:.3}", n.name, far(0.5)); }
                if n.name.starts_with("gear_") { gear += 1; if a.len() > 2 { println!("  {:24} start {s:.3} end {e:.3}", n.name); } }
            }
            if gear > 0 { geared += 1 } else { none.push(model.to_string()) }
            off.push((same, all, model.to_string()));
        }
    }
    off.sort_by(|a, b| (a.0 as f32 / a.1.max(1) as f32).total_cmp(&(b.0 as f32 / b.1.max(1) as f32)));
    println!("{read} clips read, {failed} failed, {geared} with gear nodes; nodes at rest somewhere in the clip: {} of {}", off.iter().map(|x| x.0).sum::<usize>(), off.iter().map(|x| x.1).sum::<usize>());
    println!("worst: {:?}", &off[..off.len().min(12)]);
    println!("without gear nodes: {} {:?}", none.len(), &none[..none.len().min(40)]);
    Ok(())
}
