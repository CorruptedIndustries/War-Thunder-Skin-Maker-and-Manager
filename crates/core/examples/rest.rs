//! cargo run --release -p hangar-core --example rest -- <game> [model]   parts moved by the stick whose stored pose is not the neutral one
use dagor::{anim, grp, skeleton};
use rayon::prelude::*;
use std::{collections::BTreeMap, io::{Read, Seek, SeekFrom}, sync::Mutex};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let res = std::path::Path::new(&a[0]).join("content/base/res");
    let mut packs: Vec<_> = std::fs::read_dir(res.join("aircrafts"))?.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "grp")).collect();
    packs.push(res.join("heliaircrafts.grp"));
    let far = |a: &skeleton::Mat4, b: &skeleton::Mat4| (0..12).map(|i| (a[i] - b[i]).abs()).fold(0f32, f32::max);
    let kinds: Mutex<BTreeMap<String, BTreeMap<String, Vec<String>>>> = Mutex::default();
    packs.par_iter().for_each(|p| {
        let Ok(list) = hangar_core::mesh::pack_directory(p) else { return };
        let Ok(mut f) = std::fs::File::open(p) else { return };
        let mut get = |e: &grp::Entry| { let mut b = vec![0; e.size]; f.seek(SeekFrom::Start(e.offset as u64)).ok()?; f.read_exact(&mut b).ok()?; Some(b) };
        for e in list.iter().filter(|e| e.class == grp::CLASS_ANIMATION) {
            let Some(m) = e.name.strip_suffix("_anim") else { continue };
            if a.get(1).is_some_and(|w| w != m) { continue }
            let Some(s) = list.iter().find(|x| x.name == format!("{m}_skeleton")) else { continue };
            let (Some(c), Some(s)) = (get(e).and_then(|b| anim::parse(&b).ok()), get(s).and_then(|b| skeleton::parse(&b).ok())) else { continue };
            for n in s.iter().filter(|n| ["interceptor", "spoiler", "aileron", "elevator", "rudder", "stab", "canard", "elevon"].iter().any(|w| n.name.contains(w)) && !n.name.contains("dmg") && !n.name.contains("emtr")) {
                let Some(t) = c.track(&n.name) else { continue };
                let q: Vec<skeleton::Mat4> = [0., 0.5, 1.].iter().filter_map(|k| c.sample(t, *k).ok()).map(|x| x.matrix()).collect();
                if q.len() < 3 { continue }
                let (rest, first, second) = (if far(&n.local, &q[0]) < 0.02 { "start" } else if far(&n.local, &q[1]) < 0.02 { "middle" } else if far(&n.local, &q[2]) < 0.02 { "end" } else { "other" }, far(&q[0], &q[1]) > 0.02, far(&q[1], &q[2]) > 0.02);
                let how = format!("rest at {rest:6} moves {}{}", if first { "1st " } else { "-   " }, if second { "2nd" } else { "-" });
                let base = n.name.trim_end_matches(|c: char| c.is_ascii_digit()).to_string();
                kinds.lock().unwrap().entry(base).or_default().entry(how).or_default().push(m.to_string());
            }
        }
    });
    for (n, h) in kinds.into_inner()? { println!("{n}"); for (k, v) in h { println!("    {k}  {:4}  {}", v.len(), v.iter().take(4).cloned().collect::<Vec<_>>().join(" ")); } }
    Ok(())
}
