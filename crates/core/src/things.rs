//! The game's own buildings, trees, ground equipment and weapons, for the scene an aircraft stands in. Read from the player's
//! install, like the aircraft; nothing is copied or shipped. Any of it may be missing: the scene is drawn without it then.
use crate::{Error, Result};
use dagor::{anim, blk, grp, model, reader::Reader, skeleton};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashMap}, io::{Read, Seek, SeekFrom}, path::{Path, PathBuf}, sync::{Mutex, OnceLock}};

struct Place { pack: u16, offset: usize, size: usize, class: u32 }
pub struct Things {
    packs: Vec<PathBuf>,
    places: HashMap<String, Place>,
    res: PathBuf,
    /// Materials by model, filled for whole lists at a time: the two files they come from hold 40 000 models.
    looks: Mutex<HashMap<String, Vec<model::Material>>>,
    solid: OnceLock<Option<Vec<u8>>>,
    moving: OnceLock<Option<Vec<u8>>>,
    /// How the flat pictures of far trees are laid out in their textures, for those asked about.
    flat: Mutex<HashMap<String, BTreeMap<String, Vec<f32>>>>,
}

/// Nine pictures of a tree: from eight sides and from above.
const FLAT: &str = "rendinst_baked_impostor";
const FLAT_DATA: &str = "impostor_data";
/// The simple shape an aircraft has for hits and distances.
const CLASS_COLLISION: u32 = 0xace5_0000;

/// What is known of a model without unpacking its geometry.
#[derive(Clone, Debug)]
pub struct Outline {
    pub min: [f32; 3],
    pub max: [f32; 3],
    /// Up to which distance the game draws each level of detail.
    pub ranges: Vec<f32>,
    /// The last level is a flat picture of the thing.
    pub flat: bool,
}

/// A name, its level of detail, and the parts to leave out.
#[derive(Deserialize)]
pub struct Wanted(pub String, pub usize, #[serde(default)] pub Vec<String>);

#[derive(Serialize)]
struct Set {
    class: String,
    /// By slot, without the trailing `*`; empty where there is none.
    textures: Vec<String>,
    params: BTreeMap<String, Vec<f32>>,
    vertices: usize,
    indices: usize,
    position: usize,
    norm: usize,
    uv: usize,
    /// Further texture coordinates, where the material has them.
    more: Option<[usize; 2]>,
    index: usize,
}
#[derive(Serialize)]
struct Thing { name: String, min: [f32; 3], max: [f32; 3], sets: Vec<Set> }

/// `mask_gamma=0.7,0.2,0.6,1.96` lines.
fn params(text: &str) -> BTreeMap<String, Vec<f32>> {
    text.lines().filter_map(|l| { let (k, v) = l.trim().split_once('=')?; Some((k.to_string(), v.split(',').map(|x| x.trim().parse().ok()).collect::<Option<Vec<f32>>>()?)) }).collect()
}

fn packs(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        // Tanks and ships are vehicles, not things; people are drawn in another way. Some rocket pods lie among the aircraft.
        if p.is_dir() { if !["tanks", "ships", "characters", "equipment"].iter().any(|n| p.ends_with(n)) { packs(&p, out) } } else if p.extension().is_some_and(|x| x == "grp") { out.push(p) }
    }
}

impl Things {
    pub fn index(root: &Path) -> Result<Self> {
        let res = root.join("content/base/res");
        let mut list = Vec::new();
        packs(&res, &mut list);
        list.sort();
        let all: Vec<_> = list.par_iter().map(|p| crate::mesh::pack_directory(p).unwrap_or_default()).collect();
        let mut places = HashMap::new();
        for (i, dir) in all.into_iter().enumerate() {
            for e in dir { if matches!(e.class, grp::CLASS_STATIC | grp::CLASS_DYN_MODEL | grp::CLASS_SKELETON) || e.class == grp::CLASS_ANIMATION && e.name.starts_with("unit_hangar") || e.name == FLAT_DATA || e.class == CLASS_COLLISION && list[i].to_string_lossy().contains("aircraft") { places.entry(e.name).or_insert(Place { pack: i as u16, offset: e.offset, size: e.size, class: e.class }); } }
        }
        Ok(Things { packs: list, places, res, looks: Mutex::default(), solid: OnceLock::new(), moving: OnceLock::new(), flat: Mutex::default() })
    }

    pub fn has(&self, name: &str) -> bool { self.places.contains_key(name) }

    fn read(&self, name: &str) -> Result<(u32, Vec<u8>)> {
        let p = self.places.get(name).ok_or_else(|| Error::User(format!("The game has no {name}.")))?;
        let mut f = std::fs::File::open(&self.packs[p.pack as usize])?;
        f.seek(SeekFrom::Start(p.offset as u64))?;
        let mut raw = vec![0; p.size];
        f.read_exact(&mut raw)?;
        Ok((p.class, raw))
    }

    pub fn outline(&self, name: &str) -> Result<Outline> {
        let (class, raw) = self.read(name.split('|').next().unwrap_or(name))?;
        Ok(if class == grp::CLASS_STATIC { still(&raw)? } else {
            let m = self.moving(name, &raw)?;
            Outline { min: m.bbox[0], max: m.bbox[1], ranges: m.lods.iter().map(|l| l.range).collect(), flat: false }
        })
    }

    /// The box the game measures an aircraft by, without its probes and aerials.
    pub fn hull(&self, model: &str) -> Option<[[f32; 3]; 2]> {
        let raw = self.read(&format!("{model}_collision")).ok()?.1;
        let mut r = Reader::new(&raw);
        r.u32().ok()?;
        let d = r.packed_block().ok()?;
        let d = Reader::new(&d);
        let three = |at: usize| -> Option<[f32; 3]> { Some([d.f32_at(at).ok()?, d.f32_at(at + 4).ok()?, d.f32_at(at + 8).ok()?]) };
        // After a ball, twice.
        let (lo, hi) = (three(32)?, three(44)?);
        (0..3).all(|k| lo[k] < hi[k] && lo[k].abs() < 200. && hi[k].abs() < 200.).then_some([lo, hi])
    }

    fn moving(&self, name: &str, raw: &[u8]) -> Result<model::Model> {
        let mut m = model::parse(raw, None)?;
        m.materials = self.look(name);
        Ok(m)
    }

    fn look(&self, name: &str) -> Vec<model::Material> { self.looks.lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned().unwrap_or_default() }

    /// Finds the materials of these models. Call it before `buffer`, with everything that is going to be asked for.
    pub fn learn<'a>(&self, names: impl Iterator<Item = &'a str>) {
        let mut looks = self.looks.lock().unwrap_or_else(|e| e.into_inner());
        let new: Vec<&str> = names.map(|n| n.split('|').next().unwrap_or(n)).filter(|n| !looks.contains_key(*n)).collect();
        for (class, file, kept) in [(grp::CLASS_STATIC, "riDesc.bin", &self.solid), (grp::CLASS_DYN_MODEL, "dynModelDesc.bin", &self.moving)] {
            let want: std::collections::HashSet<&str> = new.iter().copied().filter(|n| self.places.get(*n).is_some_and(|p| p.class == class)).collect();
            if want.is_empty() { continue }
            // Kept packed: unpacked into blocks they would take a hundred megabytes.
            let Some(raw) = kept.get_or_init(|| std::fs::read(self.res.join(file)).ok()) else { continue };
            match blk::parse_some(raw, &|n| want.contains(n)) {
                Ok(d) => for b in d.blocks {
                    let skin = model::skin_materials(&b);
                    if !skin.is_empty() { looks.insert(format!("{}|", b.name), skin); }
                    looks.insert(b.name.clone(), model::materials(&b));
                },
                Err(e) => eprintln!("{file}: {e}"),
            }
        }
        let mut flat = self.flat.lock().unwrap_or_else(|e| e.into_inner());
        let trees: std::collections::HashSet<&str> = new.iter().copied().filter(|n| looks.get(*n).is_some_and(|m| m.iter().any(|m| m.class == FLAT))).collect();
        if !trees.is_empty() {
            match self.pictures(&|n| trees.contains(n)) { Ok(p) => flat.extend(p), Err(e) => eprintln!("{FLAT_DATA}: {e}") }
        }
        for n in new { looks.entry(n.to_string()).or_default(); }
    }

    fn pictures(&self, want: &dyn Fn(&str) -> bool) -> Result<HashMap<String, BTreeMap<String, Vec<f32>>>> {
        let raw = Reader::new(&self.read(FLAT_DATA)?.1).packed_block()?;
        let all = blk::parse_frozen(raw.get(4..).unwrap_or_default(), want)?;
        Ok(all.blocks.into_iter().map(|b| {
            let list = |k: &str| (0..9).flat_map(|i| match b.get(&format!("{k}_{i}")) { Some(blk::Value::Reals(v)) if v.len() == 4 => v.clone(), _ => vec![0.; 4] }).collect::<Vec<f32>>();
            let scale = match b.get("scale") { Some(blk::Value::Reals(v)) => v.clone(), _ => vec![1., 1.] };
            (b.name.clone(), BTreeMap::from([("scale".to_string(), scale), ("tm".to_string(), list("tm")), ("lines".to_string(), list("lines"))]))
        }).collect())
    }

    /// `[u32 header length][JSON header][binary]`, each thing at the level of detail asked for (0 is the finest).
    /// What cannot be read comes back without geometry, so one changed model never takes the rest away.
    pub fn buffer(&self, wanted: &[Wanted]) -> Result<Vec<u8>> {
        self.learn(wanted.iter().map(|w| w.0.as_str()));
        let made: Vec<(Thing, Vec<u8>)> = wanted.par_iter().take(256).map(|Wanted(name, detail, hide)| self.one(name, *detail, hide).unwrap_or_else(|_| (Thing { name: name.clone(), min: [0.; 3], max: [0.; 3], sets: Vec::new() }, Vec::new()))).collect();
        let (mut out, mut bin) = (Vec::new(), Vec::<u8>::new());
        for (mut t, b) in made {
            let at = bin.len();
            for s in &mut t.sets { s.position += at; s.norm += at; s.uv += at; s.index += at; if let Some(m) = &mut s.more { m.iter_mut().for_each(|m| *m += at) } }
            bin.extend(b);
            out.push(t);
        }
        let mut head = serde_json::to_vec(&out)?;
        head.resize(head.len().next_multiple_of(4), b' ');
        let mut all = (head.len() as u32).to_le_bytes().to_vec();
        all.extend(head);
        all.extend(bin);
        Ok(all)
    }

    /// Somebody standing about: `model|clip|moment`, the moment from 0 to 1. They do not move here, so each may as well be caught at another.
    fn person(&self, name: &str, detail: usize) -> Result<(Thing, Vec<u8>)> {
        let mut parts = name.split('|');
        let (Some(who), Some(clip), at) = (parts.next(), parts.next(), parts.next().and_then(|v| v.parse::<f32>().ok()).unwrap_or(0.)) else { return crate::user("Nobody.") };
        let m = model::parse(&self.read(who)?.1, None)?;
        let (nodes, clip) = (skeleton::parse(&self.read(&format!("{who}_skeleton"))?.1)?, anim::parse(&self.read(clip)?.1)?);
        let mut world: Vec<skeleton::Mat4> = Vec::with_capacity(nodes.len());
        for n in &nodes {
            let local = clip.track(&n.name).and_then(|t| clip.sample(t, at.clamp(0., 1.)).ok()).map_or(n.local, |p| p.matrix());
            world.push(n.parent.map_or(local, |p| skeleton::mul(&world[p], &local)));
        }
        let look = self.look(&format!("{who}|"));
        let (mut sets, mut bin, mut lo, mut hi) = (Vec::new(), Vec::<u8>::new(), [f32::MAX; 3], [f32::MIN; 3]);
        for s in m.skins.get(detail.min(m.skins.len().saturating_sub(1))).into_iter().flatten() {
            for e in &s.elems {
                let mesh = m.posed(s, e, &|n| nodes.iter().position(|x| x.name == n).map(|i| world[i]))?;
                for p in &mesh.positions { let p = [p[0], p[1], -p[2]]; for k in 0..3 { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]) } }
                sets.push(set(&mut bin, look.get(e.material).cloned().unwrap_or_default(), None, &mesh, &skeleton::IDENTITY));
            }
        }
        if sets.is_empty() { return crate::user("This person has no shape.") }
        Ok((Thing { name: name.into(), min: lo, max: hi, sets }, bin))
    }

    fn one(&self, name: &str, detail: usize, hide: &[String]) -> Result<(Thing, Vec<u8>)> {
        if name.contains('|') { return self.person(name, detail) }
        let (class, raw) = self.read(name)?;
        let m = if class == grp::CLASS_STATIC { let mut m = model::parse_static(&raw, None)?; m.materials = self.look(name); m } else { self.moving(name, &raw)? };
        let nodes = if class == grp::CLASS_STATIC { Vec::new() } else { skeleton::parse(&self.read(&format!("{name}_skeleton"))?.1)? };
        let (mut sets, mut bin) = (Vec::new(), Vec::<u8>::new());
        let Some(lod) = m.lods.get(detail.min(m.lods.len().saturating_sub(1))) else { return crate::user("This model has no geometry.") };
        for r in lod.rigids.iter().filter(|r| !hide.iter().any(|h| h.eq_ignore_ascii_case(&r.node))) {
            // Weapons and carts are often one piece that names no node.
            let at = match nodes.iter().find(|n| n.name == r.node) { Some(n) => &n.world, None if nodes.len() < 2 => &skeleton::IDENTITY, None => continue };
            for e in &r.elems {
                let (mut mat, mesh) = (m.materials.get(e.material).cloned().unwrap_or_default(), m.mesh(e)?);
                let mut params = params(&mat.params);
                if mat.class == FLAT {
                    let Some(p) = self.flat.lock().unwrap_or_else(|e| e.into_inner()).get(name).cloned() else { continue };
                    params = p;
                    params.insert("middle".into(), vec![m.middle[1]]);
                    mat.textures = ["aa", "nt", "as"].iter().map(|t| Some(format!("{name}_{t}"))).collect();
                }
                if mesh.indices.is_empty() { continue }
                sets.push(set(&mut bin, mat, Some(params), &mesh, at));
            }
        }
        let b = m.bbox;
        Ok((Thing { name: name.into(), min: [b[0][0], b[0][1], -b[1][2]], max: [b[1][0], b[1][1], -b[0][2]], sets }, bin))
    }
}

fn set(bin: &mut Vec<u8>, mat: model::Material, known: Option<BTreeMap<String, Vec<f32>>>, mesh: &model::Mesh, at: &skeleton::Mat4) -> Set {
    let mut floats = |it: &mut dyn Iterator<Item = f32>| { let at = bin.len(); it.for_each(|v| bin.extend(v.to_le_bytes())); at };
    // Left-handed to right-handed, as for aircraft.
    let turn = |v: &[f32; 3], o: f32| -> [f32; 3] { let q: [f32; 3] = std::array::from_fn(|k| at[k] * v[0] + at[4 + k] * v[1] + at[8 + k] * v[2] + at[12 + k] * o); [q[0], q[1], -q[2]] };
    let position = floats(&mut mesh.positions.iter().flat_map(|p| turn(p, 1.)));
    let norm = floats(&mut mesh.normals.iter().flat_map(|n| turn(n, 0.)));
    let uv = floats(&mut mesh.uvs.iter().flatten().copied());
    let more = (mat.class.contains("layered") && !mat.class.contains("perlin") && mesh.more.iter().all(|u| u.len() == mesh.uvs.len())).then(|| std::array::from_fn(|k| floats(&mut mesh.more[k].iter().flatten().copied())));
    let index = bin.len();
    mesh.indices.chunks_exact(3).flat_map(|t| [t[0], t[2], t[1]]).for_each(|i| bin.extend(i.to_le_bytes()));
    Set { params: known.unwrap_or_else(|| params(&mat.params)), class: mat.class, textures: mat.textures.iter().take(12).map(|t| t.as_deref().unwrap_or_default().trim_end_matches('*').to_string()).collect(), vertices: mesh.positions.len(), indices: mesh.indices.len(), position, norm, uv, more, index }
}

/// Size and ranges of a static model, past its packed geometry.
fn still(raw: &[u8]) -> Result<Outline> {
    let mut r = Reader::new(raw);
    let head = r.u32()?;
    r.take(12)?;
    // Only very small models are not packed, and those are quick to read whole.
    if r.u32()? >> 30 != 3 {
        let m = model::parse_static(raw, None)?;
        return Ok(Outline { min: m.bbox[0], max: m.bbox[1], ranges: m.lods.iter().map(|l| l.range).collect(), flat: false });
    }
    let n = r.u32()? & 0x3fff_ffff;
    r.take(n as usize)?;
    let d = Reader::new(r.take((head & 0xff_ffff) as usize)?);
    let (at, n) = d.tab_at(0)?;
    let three = |at: usize| -> Result<[f32; 3]> { Ok([d.f32_at(at)?, d.f32_at(at + 4)?, d.f32_at(at + 8)?]) };
    Ok(Outline { min: three(16)?, max: three(28)?, ranges: (0..n.min(16)).map(|l| Ok(d.f32_at(at + l * 16 + 8)?)).collect::<Result<_>>()?, flat: head >> 24 & 1 != 0 })
}

#[cfg(test)]
mod tests {
    #[test]
    fn numbers_only() {
        let p = super::params("mask_gamma=0.7,0.2,0.6,1.96\r\natest=127\r\nname=text\r\n");
        assert_eq!(p["mask_gamma"], [0.7, 0.2, 0.6, 1.96]);
        assert_eq!(p["atest"], [127.]);
        assert_eq!(p.len(), 2);
    }
}
