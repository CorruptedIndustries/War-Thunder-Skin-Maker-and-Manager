//! The game's hangar as the game lays it out: where the aircraft and the camera stand, everything placed on the map around it,
//! its lamps, and the weapons on carts that the game sets out for each aircraft. Matrices leave here in the game's own world with
//! z negated (left-handed to right-handed), 12 numbers each: three columns and a place.
use crate::{things::Things, Error, Result};
use dagor::{blk::{Block, Value}, level::{self, Matrix}, vromfs::Archive};
use rayon::prelude::*;
use serde_json::{json, Value as Json};
use std::{collections::{BTreeMap, HashMap}, path::{Path, PathBuf}, sync::{Arc, Mutex, OnceLock}};

const TEMPLATES: [&str; 3] = ["templates/entities.blk", "templates/rendinsts_hangars.blk", "wtlibs/templates/lights.blk"];

struct Entity { template: String, at: Option<Matrix>, own: Block }

pub struct Hangar {
    settings: Block,
    /// `levels/hangar_field_premium.bin`
    pub level: String,
    rules: Block,
    pools: Vec<level::Pool>,
    entities: Vec<Entity>,
}

pub struct Hangars { root: PathBuf, aces: Archive, templates: HashMap<String, Block>, kept: Mutex<HashMap<String, Arc<Hangar>>>,
    /// Settings by model, for callers that only know what an aircraft looks like.
    units: OnceLock<HashMap<String, String>> }

fn real(b: &Block, k: &str) -> Option<f32> { match b.get(k) { Some(Value::Real(v)) => Some(*v), Some(Value::Int(v)) => Some(*v as f32), _ => None } }
fn reals<'a>(b: &'a Block, k: &str) -> Option<&'a [f32]> { match b.get(k) { Some(Value::Reals(v)) => Some(v), _ => None } }
fn yes(b: &Block, k: &str) -> bool { matches!(b.get(k), Some(Value::Bool(true))) }

fn number(v: &Value) -> Json {
    match v {
        Value::Str(s) => json!(s), Value::Int(i) => json!(i), Value::Real(r) => json!(r), Value::Bool(b) => json!(b), Value::Reals(r) => json!(r), Value::Ints(i) => json!(i), Value::Color(c) => json!(c), Value::Int64(i) => json!(i),
    }
}

/// The other hand: z goes the other way, for directions and places alike.
fn mirror(m: &Matrix) -> Matrix { [m[0], m[1], -m[2], m[3], m[4], -m[5], -m[6], -m[7], m[8], m[9], m[10], -m[11]] }

/// Turned about the vertical by degrees, as the game turns its units: x goes towards z.
fn turned(degrees: f32, at: [f32; 3]) -> Matrix {
    let (s, c) = degrees.to_radians().sin_cos();
    [c, 0., s, 0., 1., 0., -s, 0., c, at[0], at[1], at[2]]
}
fn length(v: &[f32]) -> f32 { v.iter().map(|x| x * x).sum::<f32>().sqrt() }
fn mul(a: &Matrix, b: &Matrix) -> Matrix { std::array::from_fn(|i| { let (c, r) = (i / 3, i % 3); (0..3).map(|k| a[k * 3 + r] * b[c * 3 + k]).sum::<f32>() + if c == 3 { a[9 + r] } else { 0. } }) }
/// Of a matrix that only turns and moves.
fn undo(m: &Matrix) -> Matrix {
    let p = [m[9], m[10], m[11]];
    std::array::from_fn(|i| { let (c, r) = (i / 3, i % 3); if c < 3 { m[r * 3 + c] } else { -(0..3).map(|k| m[r * 3 + k] * p[k]).sum::<f32>() } })
}

/// What stands on the map, but belongs to the ground: stains, cracks, twigs. Drawn only close by.
fn matrix(b: &Block, k: &str) -> Option<Matrix> { reals(b, k)?.try_into().ok() }

impl Hangars {
    pub fn open(root: &Path) -> Result<Self> {
        let aces = Archive::open(&std::fs::read(root.join("aces.vromfs.bin"))?)?;
        let templates = TEMPLATES.iter().filter_map(|n| aces.blk(n).ok()).flat_map(|b| b.blocks).map(|b| (b.name.clone(), b)).collect();
        Ok(Hangars { root: root.into(), aces, templates, kept: Mutex::default(), units: OnceLock::new() })
    }

    /// By the name of its settings: `hangar`, `hangar_winter`.
    pub fn get(&self, name: &str) -> Result<Arc<Hangar>> {
        let mut kept = self.kept.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(h) = kept.get(name) { return Ok(h.clone()) }
        let h = Arc::new(self.load(name)?);
        kept.insert(name.into(), h.clone());
        Ok(h)
    }

    /// The level file, from the install or from the folder in `HANGAR_LEVELS`.
    pub fn level_file(root: &Path, level: &str) -> PathBuf {
        match std::env::var_os("HANGAR_LEVELS") { Some(d) => PathBuf::from(d).join(level.trim_start_matches("levels/")), None => root.join(level) }
    }

    fn load(&self, name: &str) -> Result<Hangar> {
        if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { return crate::user("There is no such hangar.") }
        let settings = self.aces.blk(&format!("config/{name}.blk"))?;
        let level = settings.str("level").unwrap_or("levels/hangar_field_premium.bin").to_string();
        let file = std::fs::read(Self::level_file(&self.root, &level))?;
        let rig = level::blocks(&file)?.into_iter().find(|b| b.0 == "RIGz").map(|b| b.1).unwrap_or_default();
        let pools = level::placed(rig)?.into_iter().flat_map(|l| l.pools).filter(|p| !p.places.is_empty()).collect();
        let rules = self.aces.blk(&level.replace(".bin", ".blk")).unwrap_or_default();
        let mut entities = Vec::new();
        if let Some(m) = settings.str("hangarMission") { self.scene(m, 0, &mut entities) }
        Ok(Hangar { settings, level, rules, pools, entities })
    }

    fn scene(&self, file: &str, depth: usize, out: &mut Vec<Entity>) {
        let Ok(b) = self.aces.blk(file) else { return };
        for c in b.blocks {
            match c.name.as_str() {
                "import" if depth < 6 => if let Some(f) = c.str("scene") { self.scene(f, depth + 1, out) },
                "entity" => if let Some(t) = c.str("_template") { out.push(Entity { template: t.into(), at: matrix(&c, "transform"), own: c }) },
                _ => {}
            }
        }
    }

    /// A value of an entity: its own, else its template's, else that of what the template is made from.
    fn value<'a>(&'a self, template: &str, own: Option<&'a Block>, key: &str) -> Option<&'a Value> {
        fn within<'a>(b: &'a Block, key: &str) -> Option<&'a Value> { b.get(key).or_else(|| b.blocks.iter().filter(|g| g.name == "_group").find_map(|g| g.get(key))) }
        fn up<'a>(all: &'a HashMap<String, Block>, name: &str, key: &str, depth: usize) -> Option<&'a Value> {
            let b = all.get(name).filter(|_| depth < 12)?;
            within(b, key).or_else(|| b.params.iter().rev().filter(|(k, _)| k == "_use").find_map(|(_, v)| if let Value::Str(s) = v { up(all, s, key, depth + 1) } else { None }))
        }
        own.and_then(|b| within(b, key)).or_else(|| up(&self.templates, template, key, 0))
    }

    // ---- where the aircraft and the camera stand ---------------------------------------------------------------------

    pub fn stand(&self, name: &str) -> Result<Json> {
        let h = self.get(name)?;
        let s = &h.settings;
        let pick = |b: &Block, keys: &[&str]| -> Json { keys.iter().filter_map(|k| Some((k.to_string(), number(b.get(k)?)))).collect::<serde_json::Map<_, _>>().into() };
        let starting = |b: &Block, start: &str| -> Json { b.params.iter().filter(|(k, _)| k.starts_with(start)).map(|(k, v)| (k.clone(), number(v))).collect::<serde_json::Map<_, _>>().into() };
        let vars = h.rules.block("shader_vars").cloned().unwrap_or_default();
        Ok(json!({
            "hangar": name, "level": h.level,
            "time": s.block("env").and_then(|e| e.str("env")).and_then(|t| t.parse::<f32>().ok()),
            "aircraft": h.place("aircraft").map(|p| p.1), "heavy": h.place("heavy_aircraft").map(|p| p.1), "tank": h.place("tank").map(|p| p.1),
            "camera": pick(s, &["fov", "fovRange", "spheroidFov", "cameraTargetPos", "cameraRelativePos", "defaultDir", "vertRange", "minCamAlt", "cameraPlanes", "yScale", "objectSphereAirplaneYFactor", "additionalHangarCameraBias"]),
            "dof": starting(s, "dof_"), "tone": starting(&vars, "tonemap"), "shader": starting(&vars, ""),
            "weather": pick(&h.rules, &["weatherPreset", "weatherTypes", "water_level", "puddlesPowerScale", "puddlesSpread", "puddlesSeed", "wetnessPowerScale", "mudMul"]),
        }))
    }

    // ---- what stands around it ---------------------------------------------------------------------------------------

    /// `[u32 header length][JSON][f32 numbers]`: everything within `radius` of the stand at the level of detail the game would draw
    /// when the camera is up to `reach` metres from the aircraft. `fine` above 1 keeps the better levels for longer.
    pub fn level(&self, things: &Things, name: &str, place: &str, nation: &str, radius: f32, reach: f32, fine: f32) -> Result<Vec<u8>> {
        let h = self.get(name)?;
        let (stand, _) = h.place(place).or_else(|| h.place("aircraft")).ok_or_else(|| Error::User("The hangar has no place for an aircraft.".into()))?;
        let mut all: BTreeMap<&str, Vec<(Matrix, u32)>> = BTreeMap::new();
        for p in &h.pools {
            for m in &p.places {
                let r = share(m[9], m[11]);
                let tint = (0..4).map(|k| { let (a, b) = ((p.tint[0] >> (k * 8) & 255) as f32, (p.tint[1] >> (k * 8) & 255) as f32); ((a + (b - a) * r) as u32) << (k * 8) }).sum();
                all.entry(&p.name).or_default().push((*m, tint));
            }
        }
        let mut lamps = Vec::new();
        let crew: Vec<(String, Matrix)> = h.entities.iter().filter(|e| e.template == "unit_loader").filter_map(|e| self.person(e, nation)).collect();
        for (who, at) in &crew { all.entry(who).or_default().push((*at, 0x80808080)); }
        for e in &h.entities {
            let Some(at) = e.at else { continue };
            if let Some(Value::Str(n)) = self.value(&e.template, Some(&e.own), "ri_extra__name") { all.entry(n).or_default().push((at, 0x80808080)); }
            else if self.value(&e.template, Some(&e.own), "light__brightness").is_some() { if let Some(l) = self.lamp(e, &at, &stand, radius) { lamps.push(l) } }
        }
        let own = h.rules.block("overrideRiLodRange");
        let far = |m: &Matrix| length(&[m[9] - stand[9], m[10] - stand[10], m[11] - stand[11]]);
        let near: Vec<(&str, Vec<(Matrix, u32)>)> = all.into_iter().map(|(n, v)| (n, v.into_iter().filter(|(m, _)| far(m) < radius).collect::<Vec<_>>())).filter(|(_, v)| !v.is_empty()).collect();
        let shapes: Vec<_> = near.par_iter().map(|(n, _)| things.outline(n).ok()).collect();

        let (mut groups, mut floats, mut missing) = (Vec::new(), Vec::<f32>::new(), Vec::new());
        for ((n, places), shape) in near.iter().zip(shapes) {
            let Some(shape) = shape else { missing.push(*n); continue };
            let mid: [f32; 3] = std::array::from_fn(|k| (shape.min[k] + shape.max[k]) / 2.);
            let half = length(&std::array::from_fn::<f32, 3, _>(|k| (shape.max[k] - shape.min[k]) / 2.));
            let ranges = ranges(&shape, own.and_then(|o| o.block(n)));
            // By level of detail, then those that can stand between the camera and the aircraft apart from the rest.
            let mut split: BTreeMap<(usize, bool), Vec<(&Matrix, u32, f32)>> = BTreeMap::new();
            for (m, tint) in places {
                let size = half * length(&m[3..6]);
                let c: [f32; 3] = std::array::from_fn(|k| m[k] * mid[0] + m[3 + k] * mid[1] + m[6 + k] * mid[2] + m[9 + k] - stand[9 + k]);
                let from = (length(&c) - size - reach).max(0.);
                // About five picture lines at full size: not worth drawing.
                if size * 2. < from * 0.002 { continue }
                let see = (far(m) - reach).max(0.) / fine;
                let Some(l) = ranges.iter().position(|r| see < *r) else { continue };
                split.entry((l, from <= 0.)).or_default().push((m, *tint, length(&c)));
            }
            for ((detail, close), v) in split {
                let at = floats.len();
                v.iter().for_each(|(m, _, _)| floats.extend(mirror(m)));
                let plain = v.iter().all(|(_, t, _)| *t == 0x80808080);
                groups.push(json!({ "name": n, "detail": detail, "near": close, "flat": shape.flat && detail + 1 == shape.ranges.len(), "size": half * 2., "distance": v.iter().map(|x| x.2).fold(f32::MAX, f32::min), "count": v.len(), "at": at,
                    "tints": if plain { Json::Null } else { json!(v.iter().map(|x| x.1).collect::<Vec<_>>()) } }));
            }
        }
        things.learn(groups.iter().filter_map(|g| g["name"].as_str()));
        pack(&json!({ "groups": groups, "lamps": lamps, "missing": missing }), &floats)
    }

    /// One of the ground crew, as `Things` knows people. They belong to the country the aircraft is from.
    fn person(&self, e: &Entity, nation: &str) -> Option<(String, Matrix)> {
        let (class, at) = (e.own.str("setting__unit_class")?, matrix(&e.own, "setting__tm")?);
        let what = class.strip_prefix("unit_hangar_technic_")?.strip_suffix("_char")?;
        let kinds: Vec<String> = self.aces.blk("config/hangar.blk").ok()?.block("mechanics").and_then(|m| m.block(&format!("country_{nation}")).or(m.blocks.first()).cloned())
            .map(|b| b.params.iter().filter_map(|(_, v)| if let Value::Str(s) = v { Some(s.trim_end_matches("idle_").trim_end_matches('_').to_string()) } else { None }).collect()).unwrap_or_default();
        // Who and when come from the place: the same people stand there every time.
        let dice = |k: f32| ((at[9] * 12.9898 + at[11] * 78.233 + k) .sin() * 43758.547).rem_euclid(1.);
        let mut who = kinds.get((dice(1.) * kinds.len() as f32) as usize).cloned().unwrap_or("unit_hangar_technic".into());
        // The one with a book is a model of its own.
        if what.ends_with("reads") { who.push_str("_reads") }
        Some((format!("{who}|unit_hangar_technic_{what}_anim|{:.2}", dice(2.)), at))
    }

    fn lamp(&self, e: &Entity, at: &Matrix, stand: &Matrix, radius: f32) -> Option<Json> {
        let v = |k: &str| self.value(&e.template, Some(&e.own), k);
        let real = |k: &str| match v(k) { Some(Value::Real(r)) => Some(*r), Some(Value::Int(i)) => Some(*i as f32), _ => None };
        if length(&[at[9] - stand[9], at[10] - stand[10], at[11] - stand[11]]) > radius { return None }
        let color = if let Some(Value::Color(c)) = v("light__color") { *c } else { 0xffff_ffff };
        let spot = v("spot_light__cone_angle").is_some();
        let (x, y, z) = (length(&at[0..3]), length(&at[3..6]), length(&at[6..9]).max(1e-6));
        let cone = real("spot_light__cone_angle").filter(|a| *a > 0.).unwrap_or_else(|| (x.min(y) / z).atan().to_degrees() * 2.);
        Some(json!({
            "position": [at[9], at[10], -at[11]], "direction": [at[6] / z, at[7] / z, -at[8] / z], "spot": spot, "cone": cone, "inner": real("spot_light__inner_attenuation"),
            // As the game's colour picker stores them: sRGB, and its fourth number is a strength too.
            "color": [(color >> 16 & 255) as f32 / 255., (color >> 8 & 255) as f32 / 255., (color & 255) as f32 / 255.], "alpha": (color >> 24) as f32 / 255.,
            "brightness": real("light__brightness"), "radius": real("light__max_radius"), "night": !matches!(v("light__nightly"), Some(Value::Bool(false))),
            "shadows": matches!(v("spot_light__shadows"), Some(Value::Bool(true))),
        }))
    }
}

impl Hangar {
    /// A place from the settings: the unit's matrix in the game's world, and what the page is told about it.
    fn place(&self, name: &str) -> Option<(Matrix, Json)> {
        let b = self.settings.blocks.iter().find(|b| b.name == "unitPos" && b.str("hangarPlace") == Some(name))?;
        let (at, turn) = (reals(b, "modelPos").filter(|p| p.len() == 3)?, real(b, "modelRotation").unwrap_or(0.));
        let m = turned(turn, [at[0], at[1], at[2]]);
        let to = undo(&mirror(&m));
        let full: Vec<f32> = (0..4).flat_map(|c| [to[c * 3], to[c * 3 + 1], to[c * 3 + 2], if c == 3 { 1. } else { 0. }]).collect();
        Some((m, json!({ "position": [at[0], at[1], -at[2]], "rotation": turn, "matrix": full })))
    }
}

/// Between the two tints of its kind, everything on the same five metres of land gets the same share.
fn share(x: f32, z: f32) -> f32 {
    let (x, z) = ((x * 0.2).floor(), (z * 0.2).floor());
    (x * (1. + 2.7183 + 2.7813 + 1.1) + z * (1.618 + 3.1415 + 3.1415 + 1.618)).rem_euclid(1.)
}

/// A tree 180 m away is as good flat as whole, at any size of screen; the settings of this level keep them whole for longer.
const WHOLE: f32 = 180.;

/// Up to where each level of detail is drawn, with what the location itself says about it. The one between the last shape and the
/// flat picture holds both, for the moment of changing over: that is left out.
fn ranges(shape: &crate::things::Outline, own: Option<&Block>) -> Vec<f32> {
    let mut r = shape.ranges.clone();
    let own: Vec<f32> = own.map(|b| (0..8).map_while(|i| real(b, &format!("lod{i}"))).collect()).unwrap_or_default();
    let last = r.len().saturating_sub(1);
    if shape.flat && last > 1 {
        // Written for the shapes alone, or for all three.
        if let Some(v) = own.first() { r[0] = v.min(WHOLE).max(r[0]) }
        if let Some(v) = own.last().filter(|_| own.len() > 1) { r[last] = *v }
        r[last - 1] = r[last - 2];
    } else { for (a, b) in r.iter_mut().zip(&own) { *a = *b } }
    r
}

fn pack(head: &Json, floats: &[f32]) -> Result<Vec<u8>> {
    let mut head = serde_json::to_vec(head)?;
    head.resize(head.len().next_multiple_of(4), b' ');
    let mut out = (head.len() as u32).to_le_bytes().to_vec();
    out.extend(head);
    floats.iter().for_each(|f| out.extend(f.to_le_bytes()));
    Ok(out)
}

// ---- weapons on carts --------------------------------------------------------------------------------------------------

/// A weapon the game would lay out, with what decides its cart and its turn in the row.
#[derive(Debug, Clone, Default)]
struct Shell { mesh: String, bullet: String, rank: i32, mass: f32, caliber: f32, length: f32, cart: String, hide: Vec<String>, roll: f32, shift: [f32; 3] }

/// Most ground weapons shown on one side, the first angle from the nose and the shortest distances, in the game's own numbers.
const MOST: usize = 14;
const FIRST: f32 = 0.12 * std::f32::consts::PI;
const CLOSE: f32 = 7.;
const CLOSE_LARGE: f32 = 12.;

fn rank(trigger: &str) -> i32 { match trigger { "atgm" | "agm" => 5, "guided bombs" => 4, "bombs" => 3, "rockets" => 2, "torpedoes" => 1, _ => 0 } }

fn known(list: &[Shell], mesh: &str, bullet: &str) -> bool { list.iter().any(|s| if !bullet.is_empty() && !s.bullet.is_empty() { s.bullet == bullet } else { s.mesh == mesh }) }

fn shift(b: &Block) -> [f32; 3] { reals(b, "offsetForDemonstration").and_then(|v| v.try_into().ok()).unwrap_or_default() }
fn caps(b: &Block) -> Vec<String> { b.block("brokenCaps").map(|c| c.params.iter().filter_map(|(_, v)| if let Value::Str(s) = v { Some(s.to_lowercase()) } else { None }).collect()).unwrap_or_default() }

impl Hangars {
    fn weapon(&self, file: &str) -> Option<Block> { self.aces.blk(&file.to_lowercase()).ok() }

    fn add(&self, b: &Block, trigger: &str, air: &mut Vec<Shell>, ground: &mut Vec<Shell>) {
        let plain = b.str("mesh").unwrap_or_default();
        let mesh = if yes(b, "demonstrateDeployedMesh") { b.str("mesh_deployed").unwrap_or(plain) } else { plain }.to_lowercase();
        if mesh.is_empty() || mesh == "empty_mesh" { return }
        let body = ["rocket", "bomb", "torpedo"].iter().find_map(|n| b.block(n));
        let of = |k: &str| body.and_then(|r| real(r, k)).unwrap_or(-1.);
        let bullet = b.block("rocket").and_then(|r| r.str("bulletName")).unwrap_or_default().to_string();
        let mut s = Shell { mass: of("mass"), caliber: of("caliber"), length: of("length"), cart: b.str("bombCart").unwrap_or_default().into(), roll: real(b, "rollForDemonstration").unwrap_or(0.), shift: shift(b), rank: rank(trigger), mesh, bullet, hide: Vec::new() };
        if trigger == "aam" {
            // Active radar missiles first, then the other radar ones, then the ones that see heat.
            s.rank = b.block("rocket").filter(|r| r.str("guidanceType") == Some("radar")).map_or(if b.block("rocket").is_some() { 1 } else { 0 }, |r| {
                let Some(seeker) = r.block("guidance").and_then(|g| g.block("radarSeeker")) else { return 1 };
                let flag = |k: &str, other: bool| match seeker.get(k) { Some(Value::Bool(v)) => *v, _ => other };
                if flag("active", true) && !flag("semiActive", !flag("active", false)) { 3 } else { 2 }
            });
            if !known(air, &s.mesh, &s.bullet) { air.push(s) }
        } else if !known(ground, &s.mesh, &s.bullet) { s.hide = caps(b); ground.push(s) }
    }

    /// Pods of rockets are shown whole. Says whether that settled it, and what is inside otherwise.
    fn container(&self, b: &Block, trigger: &str, ground: &mut Vec<Shell>, depth: usize) -> (bool, String) {
        let inside = b.str("blk").unwrap_or_default().to_string();
        if inside.is_empty() || depth > 4 || !matches!(trigger, "rockets" | "atgm" | "agm") { return (false, inside) }
        let Some(next) = self.weapon(&inside) else { return (false, inside) };
        if yes(&next, "container") { return self.container(&next, trigger, ground, depth + 1) }
        let mesh = b.str("mesh").unwrap_or_default().to_lowercase();
        if mesh.is_empty() || b.get("dragCx").is_none() || yes(b, "dontDemonstrate") { return (false, inside) }
        if !known(ground, &mesh, &inside) { ground.push(Shell { mesh, bullet: inside.clone(), rank: rank(trigger), cart: b.str("bombCart").unwrap_or_default().into(), roll: real(b, "rollForDemonstration").unwrap_or(0.), shift: shift(b), hide: caps(b), ..Default::default() }) }
        (true, inside)
    }

    /// The settings of an aircraft, by their own name or by that of its model. Several share a model: the plainest name wins.
    fn unit(&self, name: &str) -> Result<Block> {
        const DIR: &str = "gamedata/flightmodels/";
        if let Ok(b) = self.aces.blk(&format!("{DIR}{name}.blk")) { return Ok(b) }
        let by = self.units.get_or_init(|| {
            let files: Vec<&str> = self.aces.list().filter(|n| n.strip_prefix(DIR).is_some_and(|r| r.ends_with(".blk") && !r.contains('/'))).collect();
            let mut all: Vec<(String, String)> = files.par_iter().filter_map(|f| Some((self.aces.blk(f).ok()?.str("model")?.to_lowercase(), f.to_string()))).collect();
            all.sort_by(|a, b| (a.1.len(), &a.1).cmp(&(b.1.len(), &b.1)));
            let mut out = HashMap::new();
            for (m, f) in all { out.entry(m).or_insert(f); }
            out
        });
        Ok(self.aces.blk(by.get(name).ok_or_else(|| Error::User("There is no such aircraft.".into()))?)?)
    }

    fn preset(&self, b: &Block, air: &mut Vec<Shell>, ground: &mut Vec<Shell>) {
        for w in b.blocks.iter().filter(|w| w.name == "Weapon") {
            let (Some(file), trigger) = (w.str("blk").filter(|f| !f.is_empty()), w.str("trigger").unwrap_or_default()) else { continue };
            let Some(b) = self.weapon(file) else { continue };
            if yes(&b, "fuelTankGun") || yes(&b, "boosterGun") { continue }
            if yes(&b, "container") {
                let (done, inside) = self.container(&b, trigger, ground, 0);
                if done { continue }
                if let Some(i) = Some(inside).filter(|i| !i.is_empty()).and_then(|i| self.weapon(&i)) { self.add(&i, trigger, air, ground); continue }
            } else if yes(&b, "dontDemonstrate") { continue }
            self.add(&b, trigger, air, ground);
        }
    }

    fn shells(&self, unit: &Block) -> (Vec<Shell>, Vec<Shell>) {
        let (mut air, mut ground) = (Vec::new(), Vec::new());
        if let Some(slots) = unit.block("WeaponSlots") {
            slots.blocks.iter().flat_map(|s| &s.blocks).for_each(|p| self.preset(p, &mut air, &mut ground));
        } else if let Some(p) = unit.block("weapon_presets") {
            p.blocks.iter().filter_map(|p| self.weapon(p.str("blk")?)).for_each(|p| self.preset(&p, &mut air, &mut ground));
        }
        for v in [&mut air, &mut ground] { v.sort_by(|a, b| b.rank.cmp(&a.rank).then(b.mass.total_cmp(&a.mass))) }
        (air, ground)
    }

    /// The cart for a weapon of this size, and the two points of it that carry the weapon.
    fn cart(&self, s: &Shell) -> Option<(String, [f32; 3])> {
        let name = if !s.cart.is_empty() { s.cart.clone() } else {
            let rows = self.templates.get("plane_shell_carts_cfg")?.block("shell_carts_params:array")?;
            let within = |b: &Block, k: &str, v: f32| reals(b, k).is_some_and(|r| r.len() == 2 && v >= r[0] && v <= r[1]);
            rows.blocks.iter().find(|b| within(b, "calibers", s.caliber) && within(b, "length", s.length))?.str("cartTemplate")?.to_string()
        };
        let three = |k: &str| match self.value(&name, None, k) { Some(Value::Reals(v)) if v.len() == 3 => Some([v[0], v[1], v[2]]), _ => None };
        let (a, b) = (three("bomb_cart__linkPoint1")?, three("bomb_cart__linkPoint2")?);
        let Some(Value::Str(model)) = self.value(&name, None, "simpleObject__resName") else { return None };
        Some((model.clone(), std::array::from_fn(|k| (a[k] + b[k]) / 2.)))
    }

    /// The weapons this aircraft can carry, on carts in two rows either side of its nose, as the game lays them out. `front` is how
    /// far its nose is ahead of its origin, for when the game's own measure cannot be read. In the aircraft's own axes, on ground at height 0.
    pub fn carts(&self, things: &Things, vehicle: &str, front: f32) -> Result<Vec<u8>> {
        if !vehicle.chars().all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c)) { return crate::user("There is no such aircraft.") }
        let unit = self.unit(&vehicle.to_lowercase())?;
        let front = things.hull(&unit.str("model").unwrap_or(vehicle).to_lowercase()).map_or(front, |h| h[1][0]);
        let (air, ground) = self.shells(&unit);
        let large = ground.windows(2).any(|w| w.iter().all(|s| s.length > 2. && s.caliber >= 0.6));
        let step = real(&unit, "shellsAngleStep").unwrap_or(10.8).to_radians();
        let inner = (if large { CLOSE_LARGE } else { CLOSE }).max(front * 1.1) + real(&unit, "gndWeaponCircleAddOffset").unwrap_or(0.);
        let outer = if ground.is_empty() { inner } else { inner + real(&unit, "airWeaponCircleOffset").unwrap_or(5.) };

        let mut out: BTreeMap<(String, Vec<String>), Vec<Matrix>> = BTreeMap::new();
        let mut missing = Vec::new();
        let ring = air.iter().enumerate().map(|(i, s)| (i, s, outer)).chain(ground.iter().take(MOST).enumerate().map(|(i, s)| (i, s, inner)));
        for (i, s, far) in ring {
            let Ok(shape) = things.outline(&s.mesh) else { missing.push(s.mesh.clone()); continue };
            let mut s = s.clone();
            if s.caliber <= 0. { s.caliber = (shape.max[1] - shape.min[1]).abs() }
            if s.length <= 0. { s.length = (shape.max[0] - shape.min[0]).abs() }
            for side in [1., -1.] {
                let a = ((i as f32 + 0.5) * step + FIRST) * side;
                // Its own x points away from the aircraft.
                let spot = turned(a.to_degrees(), [a.cos() * far, 0., a.sin() * far]);
                let Some((model, carry)) = self.cart(&s) else {
                    // Without a cart it hangs where it was put down.
                    if s.cart != "not" { missing.push(format!("cart for {}", s.mesh)) }
                    out.entry((s.mesh.clone(), s.hide.clone())).or_default().push(mul(&spot, &[1., 0., 0., 0., 1., 0., 0., 0., 1., 0., 0.5, 0.]));
                    continue;
                };
                let (sin, cos) = s.roll.to_radians().sin_cos();
                // Some models have their middle at the hook on their back, not at their axis.
                let lift = 0.5 + if shape.max[1].abs() < shape.min[1].abs() * 0.3 { 0.5 * cos } else { 0. };
                let lying: Matrix = [1., 0., 0., 0., cos, -sin, 0., sin, cos, carry[0] - (shape.max[0] + shape.min[0]) / 2., carry[1] + s.caliber * lift, carry[2]];
                let moved: Matrix = [1., 0., 0., 0., 1., 0., 0., 0., 1., s.shift[0], s.shift[1], s.shift[2]];
                out.entry((s.mesh.clone(), s.hide.clone())).or_default().push(mul(&mul(&spot, &lying), &moved));
                out.entry((model, Vec::new())).or_default().push(spot);
            }
        }
        let mut floats = Vec::new();
        let groups: Vec<Json> = out.iter().map(|((name, hide), v)| {
            let at = floats.len();
            v.iter().for_each(|m| floats.extend(mirror(m)));
            json!({ "name": name, "hide": hide, "detail": 0, "near": true, "count": v.len(), "at": at })
        }).collect();
        things.learn(out.keys().map(|k| k.0.as_str()));
        pack(&json!({ "groups": groups, "missing": missing, "inner": inner, "outer": outer }), &floats)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn near(a: &[f32], b: &[f32]) { assert!(a.len() == b.len() && a.iter().zip(b).all(|(x, y)| (x - y).abs() < 1e-4), "{a:?} {b:?}") }

    #[test]
    fn matrices() {
        let m = turned(30., [5., 2., -3.]);
        near(&mul(&undo(&m), &m), &[1., 0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0.]);
        // Mirroring twice changes nothing, and mirroring a product is the product of the mirrored.
        near(&mirror(&mirror(&m)), &m);
        let n = turned(-70., [1., 0., 4.]);
        near(&mirror(&mul(&m, &n)), &mul(&mirror(&m), &mirror(&n)));
    }

    #[test]
    fn detail_ranges() {
        let tree = crate::things::Outline { min: [0.; 3], max: [1.; 3], ranges: vec![70., 76., 6000.], flat: true };
        assert_eq!(ranges(&tree, None), [70., 70., 6000.]);
        let own = Block { name: "tree".into(), params: vec![("lod0".into(), Value::Real(315.)), ("lod1".into(), Value::Real(10000.))], blocks: Vec::new() };
        assert_eq!(ranges(&tree, Some(&own)), [WHOLE, WHOLE, 10000.]);
        assert_eq!(ranges(&crate::things::Outline { flat: false, ..tree }, Some(&own)), [315., 10000., 6000.]);
    }

    #[test]
    fn order_of_weapons() {
        assert_eq!(["atgm", "guided bombs", "bombs", "rockets", "torpedoes", "cannon"].map(rank), [5, 4, 3, 2, 1, 0]);
        let list = [Shell { mesh: "a".into(), bullet: "x".into(), ..Default::default() }, Shell { mesh: "b".into(), ..Default::default() }];
        assert!(known(&list, "other", "x") && known(&list, "b", "y") && known(&list, "b", "") && !known(&list, "a2", "y"));
    }
}
