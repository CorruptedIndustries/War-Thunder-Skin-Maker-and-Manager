//! A vehicle's model as one buffer the editor can hand to the GPU.
use crate::{catalog::is_hidden, Error, Result};
use dagor::{anim, blk::{Block, Value}, grp, model, skeleton};
use rayon::prelude::*;
use serde::Serialize;
use std::{collections::{BTreeMap, HashMap, HashSet}, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}};

#[derive(Clone)]
struct Place { pack: PathBuf, offset: usize, size: usize }

pub struct Models {
    places: HashMap<String, Place>,
    desc: HashMap<String, Block>,
    /// Textures used by more than one family of aircraft: engines, guns, pylons. Not anybody's own skin.
    shared: HashSet<String>,
}

/// Drawn only in motion or in combat: spinning propellers, flames, the hole a hull cuts in water, cracked glass, what a head-up display shows.
fn is_effect(class: &str) -> bool {
    class.starts_with("propeller") || matches!(class, "aces_weapon_fire" | "dynamic_null" | "water_cut_mask" | "glass_crack" | "dynamic_mfd_trans")
}

/// Glass that shows a texture: the game draws it solid where the texture's alpha is full, and clear where it is empty.
const PANE: &str = "dynamic_masked_glass_chrome";

/// What is painted as the game paints tanks: a camouflage that repeats over the whole vehicle, laid on where the alpha of its own texture is full.
fn camouflaged(class: &str) -> bool { matches!(class, "dynamic_masked_tank" | "dynamic_masked_track" | "dynamic_tank_net_atest") }

/// Aerials reach two metres into the air; a picture of a tank is not fitted to those.
fn is_aerial(node: &str) -> bool { node.contains("antenna") }

/// `f_16a_block_10` and `f_16d_barak` are one family: letters, then the first number.
fn family(model: &str) -> &str {
    let letters = model.find(|c: char| !c.is_ascii_alphabetic()).unwrap_or(model.len());
    let digits = model[letters..].strip_prefix('_').unwrap_or(&model[letters..]);
    let n = digits.find(|c: char| !c.is_ascii_digit()).unwrap_or(digits.len());
    if n == 0 { &model[..letters] } else { &model[..model.len() - digits.len() + n] }
}

/// Landing gear with its doors: `gear_l`, `gear_c12`, `gear_1r`. The game moves exactly these, in every aircraft.
fn is_gear(node: &str) -> bool {
    let Some(rest) = node.strip_prefix("gear_") else { return false };
    let rest = rest.strip_prefix(|c: char| c.is_ascii_digit()).unwrap_or(rest);
    rest.strip_prefix(['l', 'r', 'c']).is_some_and(|n| n.chars().all(|c| c.is_ascii_digit()))
}

/// The skeleton with the wheels out, or nothing when the model has no gear to move.
fn wheels_down(nodes: &[skeleton::Node], clip: &anim::Clip) -> Option<Vec<skeleton::Mat4>> {
    if !nodes.iter().any(|n| is_gear(&n.name) && clip.track(&n.name).is_some()) { return None }
    // Most clips press the springs together in their last fifth. Standing still, an aircraft sits about halfway into them.
    let (full, half) = (pose(nodes, clip, Some(1.)), pose(nodes, clip, Some(0.9)));
    let leg = |n: &str| n.trim_start_matches("gear_").trim_start_matches(|c: char| c.is_ascii_digit()).chars().next();
    let lowest = |w: &[skeleton::Mat4], side: char| nodes.iter().zip(w).filter(|(n, _)| is_gear(&n.name) && leg(&n.name) == Some(side)).map(|(_, m)| m[13]).reduce(f32::min);
    let springs: Vec<f32> = ['l', 'r', 'c'].iter().filter_map(|&s| Some(lowest(&full, s)? - lowest(&half, s)?)).collect();
    let (least, most) = springs.iter().fold((f32::MAX, f32::MIN), |(a, b), &x| (a.min(x), b.max(x)));
    // A leg that is still swinging out at that moment, or springs that work at different times, would leave it on its nose.
    Some(if most > 0.005 && least > -0.01 && most < 0.4 && most - least < 0.16 { half } else { full })
}

/// Ailerons, elevators, rudders and roll spoilers follow the stick, from one end of their clip to the other. A model is stored
/// with the stick in a corner, which leaves a spoiler standing on one wing; hands off, it is in the middle.
fn follows_stick(node: &str) -> bool { ["aileron", "elevator", "rudder", "stab"].iter().any(|w| node.starts_with(w)) }

/// Where every node is with the stick in the middle and the gear at `gear` (0 to 1), or as the model has it.
fn pose(nodes: &[skeleton::Node], clip: &anim::Clip, gear: Option<f32>) -> Vec<skeleton::Mat4> {
    let mut world: Vec<skeleton::Mat4> = Vec::with_capacity(nodes.len());
    for n in nodes {
        let at = if is_gear(&n.name) { gear } else { follows_stick(&n.name).then_some(0.5) };
        let local = at.and_then(|k| clip.track(&n.name).and_then(|t| clip.sample(t, k).ok())).map_or(n.local, |p| p.matrix());
        world.push(n.parent.map_or(local, |p| skeleton::mul(&world[p], &local)));
    }
    world
}

/// `key=value` lines of a material.
fn param(params: &str, key: &str) -> Option<f32> {
    params.lines().find_map(|l| l.trim().strip_prefix(key)?.strip_prefix('=')?.parse().ok())
}

#[derive(Serialize)]
struct Part { node: String, start: usize, count: usize,
    /// Painted with the rest, but not on this vehicle.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    hidden: bool }

#[derive(Serialize)]
struct Set {
    /// Colour texture this geometry shows, without the trailing `*`. Empty for glass.
    texture: String,
    normal: String,
    /// The camouflage it wears between what is painted, its coordinates for that, and how much of the sky each place sees. Tanks only.
    #[serde(skip_serializing_if = "String::is_empty")]
    camo: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    camo_uv: Option<usize>,
    #[serde(skip_serializing_if = "String::is_empty")]
    ao: String,
    /// Used by several unrelated aircraft.
    shared: bool,
    /// Alpha cuts holes (mesh grilles).
    cutout: bool,
    /// Alpha is see-through.
    blend: bool,
    /// For glass.
    opacity: f32,
    /// Glass with a texture of its own. Only said of a cockpit, where a skin may put a picture on it.
    pane: bool,
    /// `screen` and `mirror` have no texture, and are not glass either.
    kind: &'static str,
    vertices: usize,
    indices: usize,
    /// Byte offsets from the start of the binary section.
    position: usize,
    norm: usize,
    uv: usize,
    index: usize,
    /// Places and normals with the wheels out, when that differs.
    down: Option<[usize; 2]>,
    parts: Vec<Part>,
}

#[derive(Serialize)]
struct Header { model: String, min: [f32; 3], max: [f32; 3], sets: Vec<Set>,
    /// Where the pilot's eyes are, for a cockpit.
    #[serde(skip_serializing_if = "Option::is_none")]
    eye: Option<[f32; 3]>,
    /// Whether the wheels can come out.
    gear: bool,
    /// It stands on the ground by itself, and is painted over a camouflage.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    tank: bool }

#[derive(Default)]
struct Build { pos: Vec<[f32; 3]>, nrm: Vec<[f32; 3]>, down: Vec<[f32; 3]>, down_nrm: Vec<[f32; 3]>, moved: bool, uv: Vec<[f32; 2]>, camo: Vec<[f32; 2]>, parts: BTreeMap<String, Vec<u32>> }

/// Into the aircraft's space, for a right-handed viewer. The engine is left-handed: without this every marking reads backwards.
fn place(w: &skeleton::Mat4, p: &[f32; 3], n: &[f32; 3]) -> ([f32; 3], [f32; 3]) {
    let q: [f32; 3] = std::array::from_fn(|k| w[k] * p[0] + w[4 + k] * p[1] + w[8 + k] * p[2] + w[12 + k]);
    let v: [f32; 3] = std::array::from_fn(|k| w[k] * n[0] + w[4 + k] * n[1] + w[8 + k] * n[2]);
    let l = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
    ([q[0], q[1], -q[2]], [v[0] / l, v[1] / l, -v[2] / l])
}

impl Models {
    pub fn index(root: &Path) -> Result<Self> {
        let res = root.join("content/base/res");
        let mut packs: Vec<PathBuf> = std::fs::read_dir(res.join("aircrafts"))?.chain(std::fs::read_dir(res.join("tanks")).into_iter().flatten()).flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "grp")).collect();
        packs.extend(["heliaircrafts.grp", "aircrafts.grp"].map(|n| res.join(n)).into_iter().filter(|p| p.is_file()));
        Self::of(packs, &res)
    }

    /// The cockpits, which are a part of the game of their own. Somebody may play without it.
    pub fn cockpits(root: &Path) -> Result<Self> {
        let res = root.join("content.hq/pkg_cockpits/res");
        let packs: Vec<PathBuf> = [res.join("pkg_cockpits_aircrafts"), res.clone()].iter().flat_map(|d| std::fs::read_dir(d).into_iter().flatten().flatten()).map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "grp")).collect();
        if packs.is_empty() { return Ok(Models { places: HashMap::new(), desc: HashMap::new(), shared: HashSet::new() }) }
        Self::of(packs, &res)
    }

    fn of(packs: Vec<PathBuf>, res: &Path) -> Result<Self> {
        let (dirs, desc) = rayon::join(
            || packs.into_par_iter().filter_map(|p| pack_directory(&p).ok().map(|d| (p, d))).collect::<Vec<_>>(),
            || -> Result<_> { Ok(dagor::blk::parse(&std::fs::read(res.join("dynModelDesc.bin"))?)?) },
        );
        let mut places = HashMap::new();
        for (pack, dir) in dirs {
            for e in dir.into_iter().filter(|e| matches!(e.class, grp::CLASS_DYN_MODEL | grp::CLASS_SKELETON | grp::CLASS_ANIMATION)) {
                // Packs write some models with capitals (`stug_40_ausf_G`), settings name them without: the game does not tell them apart.
                places.insert(e.name.to_lowercase(), Place { pack: pack.clone(), offset: e.offset, size: e.size });
            }
        }
        let desc: HashMap<String, Block> = desc?.blocks.into_iter().map(|b| (b.name.to_lowercase(), b)).filter(|(n, _)| places.contains_key(n)).collect();
        let mut users: HashMap<String, HashSet<String>> = HashMap::new();
        for (model, b) in &desc {
            for (_, v) in b.block("tex").map(|t| t.params.as_slice()).unwrap_or_default() {
                if let Value::Str(t) = v { users.entry(t.trim_end_matches('*').to_string()).or_default().insert(family(model).to_string()); }
            }
        }
        let shared = users.into_iter().filter(|(_, f)| f.len() > 1).map(|(t, _)| t).collect();
        Ok(Models { places, desc, shared })
    }

    pub fn contains(&self, model: &str) -> bool {
        self.places.contains_key(model)
    }

    fn read(&self, name: &str) -> Result<Vec<u8>> {
        let p = self.places.get(name).ok_or_else(|| Error::User(format!("The game has no model called {name}.")))?;
        let mut f = std::fs::File::open(&p.pack)?;
        f.seek(SeekFrom::Start(p.offset as u64))?;
        let mut b = vec![0; p.size];
        f.read_exact(&mut b)?;
        Ok(b)
    }

    /// `[u32 header length][JSON header][padding to 4][binary]`.
    /// `detail` 0 is the finest; small pictures do with less.
    /// `hidden` names parts that this vehicle does not have.
    pub fn buffer(&self, name: &str, detail: usize, hidden: &[String]) -> Result<Vec<u8>> { self.pack(name, detail, None, hidden) }

    /// A cockpit, which has one level of detail and brings the outside of the aircraft as the pilot sees it. `eye` is in the game's space.
    pub fn inside(&self, name: &str, eye: [f32; 3]) -> Result<Vec<u8>> { self.pack(name, 0, Some([eye[0], eye[1], -eye[2]]), &[]) }

    fn pack(&self, name: &str, detail: usize, eye: Option<[f32; 3]>, hidden: &[String]) -> Result<Vec<u8>> {
        let nodes = skeleton::parse(&self.read(&format!("{name}_skeleton"))?)?;
        let m = model::parse(&self.read(name)?, self.desc.get(name))?;
        // Folded is how the model is stored, and how it is painted: in flight every door is shut.
        let clip = self.places.get(&format!("{name}_anim")).and_then(|_| anim::parse(&self.read(&format!("{name}_anim")).ok()?).ok());
        let out_ = clip.as_ref().and_then(|c| wheels_down(&nodes, c));
        let flying = clip.as_ref().map(|c| pose(&nodes, c, None));
        let mut world: HashMap<&str, usize> = nodes.iter().enumerate().map(|(i, n)| (n.name.as_str(), i)).collect();
        // The skeleton leaves its first node without a name; models call it this.
        world.entry("@root").or_insert(0);
        let lod = m.lods.get(detail.min(m.lods.len().saturating_sub(1))).ok_or_else(|| Error::User("This model has no geometry.".into()))?;

        // In a cockpit one texture serves several materials: a lamp is a lit corner of the sheet with the labels. What is painted there shows in all of them, so they are one part.
        let plain = |t: &Option<String>| t.as_deref().map(|t| t.trim_end_matches('*').to_string()).unwrap_or_default();
        let bump = |m: &model::Material| m.textures.iter().skip(1).map(plain).find(|t| t.ends_with("_n")).unwrap_or_default();
        let cut = |m: &model::Material| param(&m.params, "atest").is_some_and(|v| v > 0.);
        let mut main: HashMap<(String, bool), &model::Material> = HashMap::new();
        if eye.is_some() {
            for m in m.materials.iter().filter(|m| !is_effect(&m.class)) {
                let key = (m.textures.first().map(plain).unwrap_or_default(), cut(m));
                if !key.0.is_empty() && main.get(&key).is_none_or(|was| bump(was).is_empty() && !bump(m).is_empty()) { main.insert(key, m); }
            }
        }

        let tank = m.materials.iter().any(|m| camouflaged(&m.class));
        let mut sets: BTreeMap<(String, String, String, String, [String; 2]), Build> = BTreeMap::new();
        let (mut min, mut max) = ([f32::MAX; 3], [f32::MIN; 3]);
        for r in &lod.rigids {
            // A part without a node is a helper the engine never draws in place.
            let Some(&w) = world.get(r.node.as_str()) else { continue };
            // Bullet holes, which a cockpit keeps in a part of their own.
            if eye.is_some() && r.node == "holes" { continue }
            let (up, down) = (flying.as_ref().map_or(&nodes[w].world, |f| &f[w]), out_.as_ref().map(|o| &o[w]));
            for e in &r.elems {
                let mut mat = m.materials.get(e.material).cloned().unwrap_or_default();
                if is_effect(&mat.class) { continue }
                let mesh = m.mesh(e)?;
                let name = mat.textures.first().map(plain).unwrap_or_default();
                if let Some(same) = main.get(&(name.clone(), cut(&mat))) { mat = (*same).clone(); }
                let glass = mat.class.contains("glass") && !(eye.is_some() && mat.class == PANE);
                let b = sets.entry(named(&mat, if glass { String::new() } else { name })).or_default();
                let base = b.pos.len() as u32;
                for ((p, n), t) in mesh.positions.iter().zip(&mesh.normals).zip(&mesh.uvs) {
                    let (q, v) = place(up, p, n);
                    if !(tank && (is_aerial(&r.node) || is_hidden(hidden, &r.node))) { for k in 0..3 { min[k] = min[k].min(q[k]); max[k] = max[k].max(q[k]); } }
                    b.pos.push(q);
                    b.nrm.push(v);
                    if let Some(d) = down {
                        let (q2, v2) = place(d, p, n);
                        b.moved |= (0..3).any(|k| (q2[k] - q[k]).abs() > 1e-3);
                        b.down.push(q2);
                        b.down_nrm.push(v2);
                    }
                    b.uv.push(*t);
                }
                // Mirroring turns triangles inside out; swapping two corners turns them back.
                b.parts.entry(r.node.clone()).or_default().extend(mesh.indices.chunks_exact(3).flat_map(|t| [t[0] + base, t[2] + base, t[1] + base]));
                b.camo.extend(camo_places(&mat, &mesh));
            }
        }
        // Tracks, tow ropes and aerials bend, so several nodes hold them at once. Standing still they are as they were made.
        if tank {
            let look = self.desc.get(name).map(model::skin_materials).unwrap_or_default();
            for s in m.skins.get(detail.min(m.skins.len().saturating_sub(1))).into_iter().flatten() {
                let node = if s.node.is_empty() { s.bones.first().map(|b| b.0.clone()).unwrap_or_default() } else { s.node.clone() };
                // Aerials are called `skin`; what holds them says what they are.
                let apart = is_aerial(&node) || s.bones.iter().any(|b| is_aerial(&b.0)) || is_hidden(hidden, &node);
                for e in &s.elems {
                    let mat = look.get(e.material).cloned().unwrap_or_default();
                    if is_effect(&mat.class) { continue }
                    let mesh = m.posed(s, e, &|n| world.get(n).map(|&i| nodes[i].world))?;
                    let b = sets.entry(named(&mat, mat.textures.first().map(plain).unwrap_or_default())).or_default();
                    let base = b.pos.len() as u32;
                    for ((p, n), t) in mesh.positions.iter().zip(&mesh.normals).zip(&mesh.uvs) {
                        let (q, v) = place(&skeleton::IDENTITY, p, n);
                        if !apart { for k in 0..3 { min[k] = min[k].min(q[k]); max[k] = max[k].max(q[k]); } }
                        b.pos.push(q);
                        b.nrm.push(v);
                        b.uv.push(*t);
                    }
                    b.parts.entry(node.clone()).or_default().extend(mesh.indices.chunks_exact(3).flat_map(|t| [t[0] + base, t[2] + base, t[1] + base]));
                    b.camo.extend(camo_places(&mat, &mesh));
                }
            }
        }

        let mut bin: Vec<u8> = Vec::new();
        let floats = |bin: &mut Vec<u8>, it: &mut dyn Iterator<Item = f32>| { let at = bin.len(); it.for_each(|f| bin.extend(f.to_le_bytes())); at };
        let mut out = Vec::new();
        for ((texture, normal, class, params, [camo, ao]), b) in sets {
            let position = floats(&mut bin, &mut b.pos.iter().flatten().copied());
            let norm = floats(&mut bin, &mut b.nrm.iter().flatten().copied());
            let uv = floats(&mut bin, &mut b.uv.iter().flatten().copied());
            let down = b.moved.then(|| [&b.down, &b.down_nrm].map(|v| floats(&mut bin, &mut v.iter().flatten().copied())));
            let (index, mut parts, mut n) = (bin.len(), Vec::new(), 0);
            for (node, idx) in b.parts {
                idx.iter().for_each(|i| bin.extend(i.to_le_bytes()));
                let hidden = is_hidden(hidden, &node);
                parts.push(Part { node, start: n, count: idx.len(), hidden });
                n += idx.len();
            }
            let camo_uv = (!camo.is_empty()).then(|| floats(&mut bin, &mut b.camo.iter().flatten().copied()));
            let (shared, blend) = (self.shared.contains(&texture), class == "dynamic_alpha_blend");
            let kind = if class.starts_with("dynamic_mfd") { "screen" } else if class == "dynamic_mirror" { "mirror" } else { "" };
            out.push(Set { texture, normal, camo, camo_uv, ao, shared, blend, pane: eye.is_some() && class == PANE, kind, cutout: param(&params, "atest").is_some_and(|v| v > 0.), opacity: param(&params, "opacity").unwrap_or(0.3), vertices: b.pos.len(), indices: n, position, norm, uv, index, down, parts });
        }
        let mut head = serde_json::to_vec(&Header { model: name.into(), min, max, eye, gear: out_.is_some(), tank, sets: out })?;
        head.resize(head.len().next_multiple_of(4), b' ');
        let mut all = (head.len() as u32).to_le_bytes().to_vec();
        all.extend(head);
        all.extend(bin);
        Ok(all)
    }
}

/// What makes two pieces one part: the same textures, drawn the same way. On a tank only the cut counts of all its settings, or the hull would fall into two.
fn named(mat: &model::Material, texture: String) -> (String, String, String, String, [String; 2]) {
    let plain = |t: Option<&Option<String>>| t.and_then(|t| t.as_deref()).map(|t| t.trim_end_matches('*').to_string()).unwrap_or_default();
    let normal = (1..mat.textures.len()).map(|i| plain(mat.textures.get(i))).find(|t| t.ends_with("_n")).unwrap_or_default();
    let camo = camouflaged(&mat.class);
    let params = if camo { mat.params.lines().map(str::trim).filter(|l| l.starts_with("atest=")).collect() } else { mat.params.clone() };
    let ao = if camo || mat.class.starts_with("dynamic_tank") { Some(plain(mat.textures.get(3))).filter(|t| t.ends_with("_ao")).unwrap_or_default() } else { String::new() };
    (texture, normal, mat.class.clone(), params, [if camo { plain(mat.textures.get(1)) } else { String::new() }, ao])
}

/// Where each corner lies in the camouflage.
fn camo_places<'a>(mat: &model::Material, mesh: &'a model::Mesh) -> impl Iterator<Item = [f32; 2]> + 'a {
    let own = !mesh.more[0].is_empty();
    (0..if camouflaged(&mat.class) { mesh.uvs.len() } else { 0 }).map(move |i| if own { mesh.more[0][i] } else { mesh.uvs[i] })
}

pub fn pack_directory(p: &Path) -> Result<Vec<grp::Entry>> {
    let mut f = std::fs::File::open(p)?;
    let len = f.metadata()?.len() as usize;
    let mut head = vec![0; 16];
    f.read_exact(&mut head)?;
    let n = grp::directory_len(&head)?;
    f.take(n.saturating_sub(16) as u64).read_to_end(&mut head)?;
    Ok(grp::directory(&head, len)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn families_and_params() {
        for (m, f) in [("f_16a_block_10", "f_16"), ("fa_18d_late_malaysia", "fa_18"), ("a6m5hei", "a6"), ("mig_29n", "mig_29"), ("swordfish_mk1", "swordfish"), ("us_lau_117", "us"), ("tornado", "tornado")] {
            assert_eq!(family(m), f, "{m}");
        }
        for (n, g) in [("gear_l", true), ("gear_c12", true), ("gear_1r3", true), ("gear_l_dmg", false), ("gears", false), ("gear_", false), ("landing_light1", false)] { assert_eq!(is_gear(n), g, "{n}"); }
        assert_eq!(param("atest=127\r\nreal_two_sided=1", "atest"), Some(127.));
        assert_eq!(param("opacity=0.17", "atest"), None);
    }
}
