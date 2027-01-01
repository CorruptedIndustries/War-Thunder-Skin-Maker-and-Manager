//! The skins installed in `UserSkins`, and removing them safely.
use crate::{textblk::{self, Replace}, user, Error, Result};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::{hash::{DefaultHasher, Hash, Hasher}, path::{Path, PathBuf}, time::UNIX_EPOCH};

const PHOTOS: [&str; 5] = ["jpg", "jpeg", "png", "webp", "bmp"];
const TEXTURES: [&str; 2] = ["dds", "tga"];

#[derive(Debug, Clone, Serialize)]
pub struct File { pub name: String, pub bytes: u64 }

/// Written into a skin installed from WT Live, so its author is never lost.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Source { pub post: u64, pub url: String, pub author: String }
pub const SOURCE_FILE: &str = "wt-live.json";

#[derive(Debug, Clone, Serialize)]
pub struct Skin {
    /// Path below UserSkins with forward slashes. Also the id.
    pub id: String,
    pub name: String,
    pub bytes: u64,
    pub modified: u64,
    /// Changes whenever anything inside changes; deletion compares it.
    pub signature: String,
    /// Vehicle ids (the names of the `.blk` files).
    pub vehicles: Vec<String>,
    /// Image that shows the finished skin, if the pack has one.
    pub photo: Option<String>,
    /// Made with this app.
    pub ours: bool,
    /// Where it came from, for skins installed from WT Live.
    pub source: Option<Source>,
    /// Set when something inside is a link or cannot be read. Such a folder is never deleted.
    pub blocked: Option<String>,
    #[serde(skip)]
    pub files: Vec<File>,
}

fn ext(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

fn linked(p: &Path) -> bool {
    match std::fs::symlink_metadata(p) {
        #[cfg(windows)]
        Ok(m) => { use std::os::windows::fs::MetadataExt; m.file_type().is_symlink() || m.file_attributes() & 0x400 != 0 }
        #[cfg(not(windows))]
        Ok(m) => m.file_type().is_symlink(),
        Err(_) => true,
    }
}

fn children(p: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut v = std::fs::read_dir(p)?.map(|e| e.map(|e| e.path())).collect::<std::io::Result<Vec<_>>>()?;
    v.sort();
    Ok(v)
}

/// A folder with a `.blk` is a skin; folders above it are categories. Never returns overlapping folders.
fn roots(dir: &Path, top: bool, out: &mut Vec<PathBuf>) -> bool {
    if linked(dir) { return false }
    let Ok(list) = children(dir) else { return false };
    if !top && list.iter().any(|p| p.is_file() && ext(p) == "blk") {
        out.push(dir.to_path_buf());
        return true;
    }
    let mut found = false;
    for c in list.iter().filter(|p| p.is_dir()) {
        let below = roots(c, false, out);
        if !below && top && !linked(c) { out.push(c.clone()) }
        found |= below;
    }
    found
}

fn material(stem: &str) -> bool {
    let s = stem.to_lowercase();
    ["_c", "_n", "_nm", "_nrm", "_normal", "_ao", "_mask", "_rough", "_metal", "_dmg"].iter().any(|t| s.ends_with(t) || s.contains(&format!("{t}_")))
}

pub fn inspect(path: &Path, root: &Path) -> Skin {
    let id = path.strip_prefix(root).unwrap_or(path).to_string_lossy().replace('\\', "/");
    let mut s = Skin { name: path.file_name().unwrap_or_default().to_string_lossy().into(), id, bytes: 0, modified: 0, signature: String::new(), vehicles: vec![], photo: None, ours: false, source: None, blocked: None, files: vec![] };
    let mut h = DefaultHasher::new();
    let mut stack = vec![path.to_path_buf()];
    let mut photos: Vec<(bool, usize, String)> = vec![];
    while let Some(dir) = stack.pop() {
        if linked(&dir) { s.blocked = Some("Contains a linked folder.".into()); continue }
        let Ok(list) = children(&dir) else { s.blocked = Some("Contains a folder that cannot be read.".into()); continue };
        for c in list {
            if linked(&c) { s.blocked = Some("Contains a linked file.".into()); continue }
            if c.is_dir() { c.hash(&mut h); stack.push(c); continue }
            let Ok(m) = c.metadata() else { s.blocked = Some("Contains a file that cannot be read.".into()); continue };
            let when = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).unwrap_or_default();
            let rel = c.strip_prefix(path).unwrap_or(&c).to_string_lossy().replace('\\', "/");
            (&rel, m.len(), when.as_nanos()).hash(&mut h);
            s.bytes += m.len();
            s.modified = s.modified.max(when.as_secs());
            let (e, stem) = (ext(&c), c.file_stem().unwrap_or_default().to_string_lossy().to_string());
            if e == "blk" { s.vehicles.push(stem.to_lowercase()) }
            if rel == "hangar.json" { s.ours = true }
            if rel == SOURCE_FILE && m.len() < 4096 { s.source = std::fs::read(&c).ok().and_then(|b| serde_json::from_slice(&b).ok()) }
            if PHOTOS.contains(&e.as_str()) && !material(&stem) {
                let named = ["preview", "screenshot", "cover", "thumb"].iter().any(|w| stem.to_lowercase().contains(w));
                photos.push((!named, rel.matches('/').count(), rel.clone()));
            }
            s.files.push(File { name: rel, bytes: m.len() });
        }
    }
    photos.sort();
    s.photo = photos.into_iter().next().map(|p| p.2);
    s.vehicles.sort();
    s.vehicles.dedup();
    s.signature = format!("{:016x}", h.finish());
    s
}

pub fn scan(root: &Path) -> Vec<Skin> {
    let mut list = Vec::new();
    roots(root, true, &mut list);
    list.sort();
    list.dedup();
    list.par_iter().map(|p| inspect(p, root)).collect()
}

/// Resolve an id to a folder strictly inside `root`, refusing links and `..`.
pub fn locate(root: &Path, id: &str) -> Result<PathBuf> {
    let mut p = root.to_path_buf();
    if id.is_empty() { return user("No skin was given.") }
    for part in id.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.contains(['\\', ':']) { return user("That is not a folder inside UserSkins.") }
        p.push(part);
        if linked(&p) { return user("That skin is a link or no longer exists. Refresh the library.") }
    }
    Ok(p)
}

/// The texture list of one vehicle in a skin, keeping only files that exist.
pub fn mapping(root: &Path, id: &str, vehicle: &str) -> Result<Vec<Replace>> {
    let dir = locate(root, id)?;
    // Some packs keep a variant's files one folder down; file names in a `.blk` are relative to it.
    let files = inspect(&dir, root).files;
    let blk = files.iter().map(|f| f.name.as_str()).filter(|n| Path::new(n).extension().is_some_and(|e| e.eq_ignore_ascii_case("blk")))
        .filter(|n| Path::new(n).file_stem().is_some_and(|s| s.eq_ignore_ascii_case(vehicle))).min_by_key(|n| n.matches('/').count());
    let Some(blk) = blk else { return user("This skin has no file for that vehicle.") };
    let below = blk.rsplit_once('/').map(|(d, _)| format!("{d}/")).unwrap_or_default();
    let text = String::from_utf8_lossy(&std::fs::read(dir.join(blk))?).into_owned();
    Ok(textblk::replacements(&text).into_iter().map(|r| Replace { to: format!("{below}{}", r.to.replace('\\', "/")), ..r }).filter(|r| file(root, id, &r.to).is_ok()).collect())
}

/// A file inside a skin, for reading.
pub fn file(root: &Path, id: &str, name: &str) -> Result<PathBuf> {
    let p = locate(root, &format!("{id}/{}", name.replace('\\', "/")))?;
    let e = ext(&p);
    if !p.is_file() || !(PHOTOS.contains(&e.as_str()) || TEXTURES.contains(&e.as_str())) { return user("That file is not an image in this skin.") }
    Ok(p)
}

#[derive(Debug, Clone, Deserialize)]
pub struct Target { pub id: String, pub signature: String }

#[derive(Debug, Serialize)]
pub struct Deleted { pub removed: Vec<String>, pub failed: Vec<(String, String)>, pub bytes: u64 }

/// Delete exactly what was reviewed: every folder is checked against the signature the person saw
/// before anything is touched, and one mismatch stops the whole batch.
pub fn delete(root: &Path, targets: &[Target], permanent: bool) -> Result<Deleted> {
    if targets.is_empty() { return user("Select at least one skin.") }
    let mut list = Vec::new();
    for t in targets {
        let path = locate(root, &t.id)?;
        let now = inspect(&path, root);
        if let Some(why) = now.blocked { return user(format!("{} was not deleted. {why}", now.name)) }
        if now.signature != t.signature { return user(format!("{} changed since you looked at it. Nothing was deleted. Refresh and review again.", now.name)) }
        list.push((path, now.id, now.bytes));
    }
    let mut out = Deleted { removed: vec![], failed: vec![], bytes: 0 };
    for (path, id, bytes) in list {
        let r = if permanent { std::fs::remove_dir_all(&path).map_err(Error::from) } else { trash::delete(&path).map_err(|e| Error::User(format!("The Recycle Bin refused it: {e}"))) };
        match r {
            Ok(()) => { out.bytes += bytes; out.removed.push(id) }
            Err(e) => out.failed.push((id, e.to_string())),
        }
    }
    Ok(out)
}
