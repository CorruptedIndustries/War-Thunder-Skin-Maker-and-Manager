//! cargo run --release -p hangar-core --example walls -- <War Thunder dir> [every n-th]   how much of what is around the pilot wears the aircraft's own skin
use hangar_core::{catalog, mesh::Models};
use rayon::prelude::*;
use serde_json::Value;
use std::{collections::HashSet, path::Path};
fn head(b: &[u8]) -> (Value, usize) { let n = u32::from_le_bytes(b[..4].try_into().unwrap()) as usize; (serde_json::from_slice(&b[4..4 + n]).unwrap(), 4 + n) }
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let facing = a.get(2).is_none_or(|x| x != "back");
    let (root, step) = (Path::new(&a[0]), a.get(1).and_then(|s| s.parse().ok()).unwrap_or(12usize));
    let (outer, inner) = (Models::index(root)?, Models::cockpits(root)?);
    let list: Vec<_> = catalog::load(root, "English")?.into_iter().step_by(step).collect();
    let mut rows: Vec<(f32, String, String)> = list.par_iter().filter_map(|v| {
        let name = format!("{}_cockpit", v.model);
        let eye = catalog::eye(root, &v.id).ok()??;
        let b = if inner.contains(&name) { &inner } else { &outer }.inside(&name, eye).ok()?;
        let (o, _) = head(&outer.buffer(&v.model, 0, &[]).ok()?);
        let skin: HashSet<String> = o["sets"].as_array()?.iter().filter_map(|s| s["texture"].as_str()).filter(|t| !["cockpit", "interior", "inside", "pilot"].iter().any(|w| t.contains(w))).map(str::to_string).collect();
        let (h, at) = head(&b);
        let f = |o: usize| f32::from_le_bytes(b[at + o..at + o + 4].try_into().unwrap());
        let u = |o: usize| u32::from_le_bytes(b[at + o..at + o + 4].try_into().unwrap()) as usize;
        let e: Vec<f32> = h["eye"].as_array()?.iter().map(|x| x.as_f64().unwrap() as f32).collect();
        let (mut own, mut main, mut which) = (0f32, 0f32, String::new());
        for s in h["sets"].as_array()? {
            let t = s["texture"].as_str()?; if t.is_empty() || s["pane"] == true { continue }
            let (pos, idx, n) = (s["position"].as_u64()? as usize, s["index"].as_u64()? as usize, s["indices"].as_u64()? as usize);
            let mut near = 0f32;
            for i in (0..n).step_by(3) {
                let p: [[f32; 3]; 3] = std::array::from_fn(|k| { let v = u(idx + (i + k) * 4); std::array::from_fn(|c| f(pos + v * 12 + c * 4)) });
                let c: [f32; 3] = std::array::from_fn(|k| (p[0][k] + p[1][k] + p[2][k]) / 3. - e[k]);
                // Around the pilot and not above the sill, where the outside would be seen through the glass.
                if c.iter().map(|x| x * x).sum::<f32>() > 1.0 || c[1] > -0.25 { continue }
                let (q, r): ([f32; 3], [f32; 3]) = (std::array::from_fn(|k| p[1][k] - p[0][k]), std::array::from_fn(|k| p[2][k] - p[0][k]));
                // Turned towards the pilot, or it is only the back of the outer skin.
                let nrm: [f32; 3] = std::array::from_fn(|k| (0..3).map(|j| f(s["norm"].as_u64().unwrap() as usize + u(idx + (i + j) * 4) * 12 + k * 4)).sum());
                if (nrm[0] * c[0] + nrm[1] * c[1] + nrm[2] * c[2] < 0.) != facing { continue }
                near += ((q[1] * r[2] - q[2] * r[1]).powi(2) + (q[2] * r[0] - q[0] * r[2]).powi(2) + (q[0] * r[1] - q[1] * r[0]).powi(2)).sqrt() / 2.;
            }
            if skin.contains(t) { main += near; if near > 0.3 { which = t.into() } } else { own += near }
        }
        Some((main / (main + own).max(1e-3), v.id.clone(), which))
    }).collect();
    rows.sort_by(|a, b| b.0.total_cmp(&a.0));
    let n = |t: f32| rows.iter().filter(|r| r.0 > t).count();
    println!("{} aircraft: more than 10 % {} , 30 % {}, 60 % {}", rows.len(), n(0.1), n(0.3), n(0.6));
    for r in rows.iter().take(14) { println!("{:4.0} %  {}  {}", r.0 * 100., r.1, r.2) }
    Ok(())
}
