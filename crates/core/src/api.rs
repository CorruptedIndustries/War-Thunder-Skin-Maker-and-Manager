//! One dispatcher for every transport. Arguments are JSON plus an optional binary body; answers are JSON or bytes.
use crate::{catalog::{self, Vehicle}, chosen, compact::Compact, export::Staging, game, ground, live::{Live, Query}, looks, mesh::Models, pictures, projects::Store, skins, textures::Index, things::Things, user, Error, Result};
use serde_json::{json, Value};
use std::{collections::HashMap, path::{Path, PathBuf}, sync::{Arc, Mutex, OnceLock}};

pub enum Reply { Json(Value), Bytes(Vec<u8>) }

struct Loaded {
    root: PathBuf,
    /// By language: the names change with it.
    vehicles: Mutex<HashMap<String, Arc<Vec<Vehicle>>>>,
    models: OnceLock<Models>,
    cockpits: OnceLock<Models>,
    textures: OnceLock<Index>,
    all_textures: OnceLock<Index>,
    things: OnceLock<Things>,
    hangars: OnceLock<crate::hangar::Hangars>,
    /// Held while something is being indexed, so two requests never do the same scan twice.
    building: Mutex<()>,
}

pub struct Api { data: PathBuf, store: Store, game: Mutex<Option<Arc<Loaded>>>, staging: Mutex<Option<Staging>>,
    /// The project open in the editor, so it can be opened again if the page dies.
    editing: Mutex<Option<String>>,
    live: Live,
    compact: Compact }

fn str<'a>(a: &'a Value, k: &str) -> Result<&'a str> {
    a[k].as_str().ok_or_else(|| Error::User(format!("Missing {k}.")))
}

impl Loaded {
    fn new(root: PathBuf) -> Arc<Self> {
        Arc::new(Loaded { root, vehicles: Mutex::default(), models: OnceLock::new(), cockpits: OnceLock::new(), textures: OnceLock::new(), all_textures: OnceLock::new(), things: OnceLock::new(), hangars: OnceLock::new(), building: Mutex::new(()) })
    }
    fn once<'a, T>(&self, cell: &'a OnceLock<T>, make: impl FnOnce() -> Result<T>) -> Result<&'a T> {
        if let Some(v) = cell.get() { return Ok(v) }
        let _g = self.building.lock().unwrap_or_else(|e| e.into_inner());
        if cell.get().is_none() { let _ = cell.set(make()?); }
        Ok(cell.get().expect("just set"))
    }
    fn vehicles(&self, lang: &str) -> Result<Arc<Vec<Vehicle>>> {
        let models = self.models()?;
        let mut kept = self.vehicles.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(v) = kept.get(lang) { return Ok(v.clone()) }
        let list = Arc::new(catalog::load(&self.root, lang)?.into_iter().filter(|v| models.contains(&v.model)).collect::<Vec<_>>());
        kept.insert(lang.into(), list.clone());
        Ok(list)
    }
    fn models(&self) -> Result<&Models> { self.once(&self.models, || Models::index(&self.root)) }
    /// What the pilot sees, and from where. Some older aircraft keep their cockpit beside the aircraft itself.
    fn cockpit(&self, vehicle: &str, model: &str) -> Result<Vec<u8>> {
        let name = format!("{model}_cockpit");
        let apart = self.once(&self.cockpits, || Models::cockpits(&self.root))?;
        let from = if apart.contains(&name) { apart } else { self.models()? };
        match catalog::eye(&self.root, vehicle)? {
            Some(eye) if from.contains(&name) => from.inside(&name, eye),
            _ => user("The game has no cockpit for this aircraft."),
        }
    }
    fn textures(&self, name: &str) -> Result<&Index> {
        let near = self.once(&self.textures, || Ok(Index::build(&self.root, false)))?;
        if near.contains(name) { return Ok(near) }
        self.everything()
    }
    fn everything(&self) -> Result<&Index> { self.once(&self.all_textures, || Ok(Index::build(&self.root, true))) }
    fn things(&self) -> Result<&Things> { self.once(&self.things, || Things::index(&self.root)) }
    fn hangars(&self) -> Result<&crate::hangar::Hangars> { self.once(&self.hangars, || crate::hangar::Hangars::open(&self.root)) }
    fn skins(&self) -> PathBuf { self.root.join("UserSkins") }
}

impl Api {
    pub fn new(data: &Path) -> Result<Self> { Self::with(data, Live::new(data)) }

    pub fn with(data: &Path, live: Live) -> Result<Self> {
        std::fs::create_dir_all(data)?;
        let saved = std::fs::read(data.join("settings.json")).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
        let root = saved.as_ref().and_then(|s| s["game"].as_str()).and_then(|p| game::check(p).ok()).or_else(|| game::discover().into_iter().next());
        Ok(Api { data: data.into(), store: Store::new(data)?, game: Mutex::new(root.map(Loaded::new)), staging: Mutex::new(None), live, compact: Compact::default(), editing: Mutex::new(std::env::var("HANGAR_RESUME").ok().filter(|s| !s.is_empty())) })
    }

    fn game(&self) -> Result<Arc<Loaded>> {
        self.game.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or_else(|| Error::User("Choose your War Thunder folder first.".into()))
    }

    fn shelf(&self, a: &Value) -> Result<PathBuf> {
        if a["live"] == json!(true) { Ok(self.live.shelf()) } else { Ok(self.game()?.skins()) }
    }

    pub fn editing(&self) -> Option<String> {
        self.editing.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn call(&self, name: &str, a: &Value, body: &[u8]) -> Result<Reply> {
        let ok = |v: Value| Ok(Reply::Json(v));
        match name {
            "status" => {
                let g = self.game.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|g| g.root.display().to_string());
                ok(json!({ "game": g, "found": game::discover().iter().map(|p| p.display().to_string()).collect::<Vec<_>>(), "version": env!("CARGO_PKG_VERSION"), "resume": self.editing() }))
            }
            "set_game" => {
                let root = game::check(str(a, "path")?)?;
                std::fs::write(self.data.join("settings.json"), serde_json::to_vec(&json!({ "game": root }))?)?;
                *self.game.lock().unwrap_or_else(|e| e.into_inner()) = Some(Loaded::new(root));
                ok(json!(true))
            }
            "vehicles" => ok(serde_json::to_value(&*self.game()?.vehicles(a["language"].as_str().unwrap_or("English"))?)?),
            "flags" => ok(json!(pictures::flags(&self.game()?.root)?)),
            "pictures" => Ok(Reply::Bytes(pictures::sheet(&self.game()?.root, &serde_json::from_value::<Vec<String>>(a["ids"].clone())?)?)),
            "mesh" => {
                let g = self.game()?;
                let list = match a["vehicle"].as_str() { Some(_) => Some(g.vehicles(a["language"].as_str().unwrap_or("English"))?), None => None };
                let hidden = list.as_ref().and_then(|l| l.iter().find(|v| Some(v.id.as_str()) == a["vehicle"].as_str())).map(|v| v.hidden.as_slice()).unwrap_or_default();
                Ok(Reply::Bytes(g.models()?.buffer(str(a, "model")?, a["detail"].as_u64().unwrap_or(0) as usize, hidden)?))
            }
            "cockpit" => Ok(Reply::Bytes(self.game()?.cockpit(str(a, "vehicle")?, str(a, "model")?)?)),
            "texture" => { let n = str(a, "name")?; Ok(Reply::Bytes(self.game()?.textures(n)?.read(n)?)) }

            // The scene around an aircraft.
            "things" => Ok(Reply::Bytes(self.game()?.things()?.buffer(&serde_json::from_value::<Vec<crate::things::Wanted>>(a["items"].clone())?)?)),
            "surface" => Ok(Reply::Bytes(self.game()?.everything()?.chain(str(a, "name")?, a["size"].as_u64().unwrap_or(1024) as usize)?)),
            "ground" => { let (g, n) = (self.game()?, |k: &str| a[k].as_f64().unwrap_or(0.) as f32); Ok(Reply::Bytes(ground::buffer(&g.root, str(a, "level")?, [n("x"), n("z")], g.everything()?)?)) }

            // The game's real hangar: `hangar` or `hangar_winter`, and `aircraft` or `heavy_aircraft` for the place in it.
            "stand" => ok(self.game()?.hangars()?.stand(a["hangar"].as_str().unwrap_or("hangar"))?),
            "level" => { let (g, f) = (self.game()?, |k: &str, other: f64| a[k].as_f64().unwrap_or(other) as f32); Ok(Reply::Bytes(g.hangars()?.level(g.things()?, a["hangar"].as_str().unwrap_or("hangar"), a["place"].as_str().unwrap_or("aircraft"), a["nation"].as_str().unwrap_or("usa"), f("radius", 700.), f("reach", 16.), f("fine", 1.))?)) }
            "noise" => Ok(Reply::Bytes(crate::noise::volume().to_vec())),
            "surfaces" => Ok(Reply::Bytes(self.game()?.everything()?.chains(&serde_json::from_value::<Vec<(String, usize)>>(a["items"].clone())?))),
            "carts" => { let g = self.game()?; Ok(Reply::Bytes(g.hangars()?.carts(g.things()?, str(a, "vehicle")?, a["front"].as_f64().unwrap_or(9.) as f32)?)) }

            "skins" => { let g = self.game()?; ok(serde_json::to_value(skins::scan(&g.skins()))?) }
            "skin" => {
                let (g, id) = (self.game()?, str(a, "id")?);
                let s = skins::inspect(&skins::locate(&g.skins(), id)?, &g.skins());
                ok(json!({ "files": s.files, "signature": s.signature }))
            }
            // `live` looks in the skin that was just downloaded, before it is installed.
            "skin_map" => { let root = self.shelf(a)?; ok(serde_json::to_value(skins::mapping(&root, str(a, "id")?, str(a, "vehicle")?)?)?) }
            "chosen" => ok(json!(chosen::read())),
            "skin_look" => { let root = self.shelf(a)?; Ok(Reply::Bytes(looks::small(&skins::file(&root, str(a, "id")?, str(a, "name")?)?, a["size"].as_u64().unwrap_or(512) as usize)?)) }
            "look" => Ok(Reply::Bytes(looks::load(&self.data, str(a, "key")?).unwrap_or_default())),
            "save_look" => { looks::save(&self.data, str(a, "key")?, body)?; ok(json!(true)) }
            "skin_photo" => {
                let g = self.game()?;
                let img = image::ImageReader::open(skins::file(&g.skins(), str(a, "id")?, str(a, "name")?)?)?.with_guessed_format()?.decode()?;
                let mut out = std::io::Cursor::new(Vec::new());
                img.thumbnail(640, 420).to_rgb8().write_to(&mut out, image::ImageFormat::Jpeg)?;
                Ok(Reply::Bytes(out.into_inner()))
            }
            "delete_skins" => {
                let g = self.game()?;
                let targets: Vec<skins::Target> = serde_json::from_value(a["items"].clone())?;
                ok(serde_json::to_value(skins::delete(&g.skins(), &targets, a["permanent"] == json!(true))?)?)
            }

            // Making skins smaller. `job` is a number that grows, so that a late cancel stops only what it was meant for. The
            // skins may come as the body, because the names of a whole library are too long for the arguments.
            "compact_plan" => {
                let (g, ids) = (self.game()?, if body.is_empty() { serde_json::from_value::<Option<Vec<String>>>(a["ids"].clone())? } else { serde_json::from_slice(body)? });
                ok(serde_json::to_value(self.compact.plan(&g.skins(), ids.as_deref(), a["job"].as_u64().unwrap_or(u64::MAX))?)?)
            }
            "compact_run" => {
                let (g, targets) = (self.game()?, if body.is_empty() { serde_json::from_value::<Vec<skins::Target>>(a["items"].clone())? } else { serde_json::from_slice(body)? });
                let options = serde_json::from_value::<Option<_>>(a["options"].clone())?.unwrap_or_default();
                ok(serde_json::to_value(self.compact.run(&g.skins(), &targets, options, a["job"].as_u64().unwrap_or(u64::MAX))?)?)
            }
            "compact_progress" => ok(json!(self.compact.progress())),
            "compact_cancel" => { if let Some(job) = a["job"].as_u64() { self.compact.cancel(job) } ok(json!(true)) }

            "live_feed" => ok(serde_json::to_value(self.live.feed(&serde_json::from_value::<Query>(a.clone())?)?)?),
            "live_filters" => ok(serde_json::to_value(self.live.filters()?)?),
            "live_image" => Ok(Reply::Bytes(self.live.image(str(a, "url")?)?)),
            "live_contents" => ok(serde_json::to_value(self.live.contents(str(a, "link")?)?)?),
            "live_download" => ok(serde_json::to_value(self.live.download(str(a, "link")?, str(a, "name")?)?)?),
            "live_progress" => ok(json!(self.live.progress())),
            "live_cancel" => { self.live.cancel(); ok(json!(true)) }
            "live_install" => {
                let g = self.game()?;
                let ids: Vec<String> = serde_json::from_value(a["ids"].clone())?;
                ok(json!(self.live.install(&g.skins(), &ids, &serde_json::from_value(a["source"].clone())?)?))
            }

            "export_begin" => { *self.staging.lock().unwrap_or_else(|e| e.into_inner()) = Some(Staging::new(&self.data)?); ok(json!(true)) }
            "export_texture" => {
                let mut s = self.staging.lock().unwrap_or_else(|e| e.into_inner());
                let Some(s) = s.as_mut() else { return user("Start the export again.") };
                let n = |k: &str| a[k].as_u64().unwrap_or(0) as usize;
                ok(json!({ "bytes": s.add(str(a, "texture")?, body, n("width"), n("height"), a["surface"] == json!(true), a["over"] == json!(true))? }))
            }
            // Textures of the skin that was painted over, as they are.
            "export_keep" => {
                let root = self.shelf(a)?;
                let mut s = self.staging.lock().unwrap_or_else(|e| e.into_inner());
                let Some(s) = s.as_mut() else { return user("Start the export again.") };
                for r in serde_json::from_value::<Vec<crate::textblk::Replace>>(a["files"].clone())? { s.keep(&r.from, &skins::file(&root, str(a, "skin")?, &r.to)?, &r.slot)?; }
                ok(json!(true))
            }
            // The game's own camouflage, for what is left of it between the paint.
            "export_camo" => {
                let (g, name) = (self.game()?, str(a, "texture")?);
                let chain = g.textures(a["from"].as_str().unwrap_or(name))?.chain(a["from"].as_str().unwrap_or(name), 4096)?;
                let mut s = self.staging.lock().unwrap_or_else(|e| e.into_inner());
                let Some(s) = s.as_mut() else { return user("Start the export again.") };
                s.pin(name, &chain)?;
                ok(json!(true))
            }
            "export_install" => {
                let g = self.game()?;
                let Some(s) = self.staging.lock().unwrap_or_else(|e| e.into_inner()).take() else { return user("Start the export again.") };
                let folder = s.install(&g.skins(), str(a, "title")?, str(a, "vehicle")?, (!body.is_empty()).then_some(body))?;
                ok(json!({ "folder": folder, "path": g.skins().join(&folder) }))
            }

            // Next to the person's other pictures; next to the app's data when that was put somewhere special.
            "save_picture" => {
                if !body.starts_with(b"\x89PNG") { return user("That is not a picture.") }
                let home = if std::env::var_os("HANGAR_DATA").is_some() || cfg!(debug_assertions) || std::env::var_os("HANGAR_PICTURES").is_some() { std::env::var_os("HANGAR_PICTURES").map(PathBuf::from) } else { dirs::picture_dir() };
                let dir = home.unwrap_or_else(|| self.data.join("pictures")).join(crate::NAME);
                std::fs::create_dir_all(&dir)?;
                let name = crate::export::folder_name(str(a, "name")?).unwrap_or_else(|_| "Aircraft".into());
                let path = (1..10_000).map(|i| dir.join(if i == 1 { format!("{name}.png") } else { format!("{name}_{i}.png") })).find(|p| !p.exists()).ok_or_else(|| Error::User("There are too many pictures of that name.".into()))?;
                std::fs::write(&path, body)?;
                ok(json!({ "path": path }))
            }

            "editing" => { *self.editing.lock().unwrap_or_else(|e| e.into_inner()) = a["id"].as_str().map(str::to_string); ok(json!(true)) }
            "projects" => ok(json!(self.store.list()?)),
            "project" => ok(self.store.load(str(a, "id")?)?),
            "save_project" => { self.store.save(str(a, "id")?, &serde_json::from_slice(body)?)?; ok(json!(true)) }
            "save_preview" => { self.store.set_preview(str(a, "id")?, body)?; ok(json!(true)) }
            "project_preview" => Ok(Reply::Bytes(self.store.preview(str(a, "id")?)?)),
            "delete_project" => { self.store.delete(str(a, "id")?)?; ok(json!(true)) }
            "add_image" => ok(json!(self.store.add_image(body)?)),
            "image" => Ok(Reply::Bytes(self.store.image(str(a, "name")?)?)),
            _ => user(format!("Unknown request {name}.")),
        }
    }
}
