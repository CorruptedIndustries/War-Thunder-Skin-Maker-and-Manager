//! Editable projects: one JSON file each, plus the images they use (stored once, by content).
use crate::{user, Result};
use serde_json::Value;
use std::{hash::{DefaultHasher, Hash, Hasher}, path::{Path, PathBuf}};

pub struct Store { dir: PathBuf }

fn safe(id: &str) -> Result<&str> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return user("Unexpected project id.") }
    Ok(id)
}

fn replace(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    Ok(std::fs::rename(tmp, path)?)
}

impl Store {
    pub fn new(data: &Path) -> Result<Self> {
        let dir = data.join("projects");
        std::fs::create_dir_all(dir.join("images"))?;
        Ok(Store { dir })
    }

    pub fn save(&self, id: &str, project: &Value) -> Result<()> {
        replace(&self.dir.join(format!("{}.json", safe(id)?)), &serde_json::to_vec(project)?)
    }

    pub fn load(&self, id: &str) -> Result<Value> {
        Ok(serde_json::from_slice(&std::fs::read(self.dir.join(format!("{}.json", safe(id)?)))?)?)
    }

    pub fn set_preview(&self, id: &str, png: &[u8]) -> Result<()> {
        replace(&self.dir.join(format!("{}.png", safe(id)?)), png)
    }

    pub fn preview(&self, id: &str) -> Result<Vec<u8>> {
        Ok(std::fs::read(self.dir.join(format!("{}.png", safe(id)?)))?)
    }

    pub fn list(&self) -> Result<Vec<Value>> {
        let mut out: Vec<(std::time::SystemTime, Value)> = Vec::new();
        for e in std::fs::read_dir(&self.dir)?.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "json")) {
            let Ok(v) = std::fs::read(e.path()).map_err(crate::Error::from).and_then(|b| Ok(serde_json::from_slice::<Value>(&b)?)) else { continue };
            let when = e.metadata()?.modified()?;
            let secs = when.duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
            out.push((when, serde_json::json!({ "id": v["id"], "title": v["title"], "vehicle": v["vehicle"], "modified": secs })));
        }
        out.sort_by_key(|x| std::cmp::Reverse(x.0));
        Ok(out.into_iter().map(|x| x.1).collect())
    }

    /// Projects go to the Recycle Bin; images stay, because another project may use them.
    pub fn delete(&self, id: &str) -> Result<()> {
        for ext in ["json", "png"] {
            let p = self.dir.join(format!("{}.{ext}", safe(id)?));
            if p.exists() { trash::delete(&p).map_err(|e| crate::Error::User(format!("The Recycle Bin refused it: {e}")))?; }
        }
        Ok(())
    }

    pub fn add_image(&self, bytes: &[u8]) -> Result<String> {
        // Decode first: only real images are stored, and only in formats the editor can show again.
        let kind = image::guess_format(bytes)?;
        let ext = match kind {
            image::ImageFormat::Png => "png",
            image::ImageFormat::Jpeg => "jpg",
            image::ImageFormat::WebP => "webp",
            image::ImageFormat::Bmp => "bmp",
            _ => return user("Use a PNG, JPG, WebP or BMP image."),
        };
        let mut h = DefaultHasher::new();
        bytes.hash(&mut h);
        let id = format!("{:016x}-{:x}", h.finish(), bytes.len());
        let p = self.dir.join("images").join(format!("{id}.{ext}"));
        if !p.exists() { replace(&p, bytes)?; }
        Ok(format!("{id}.{ext}"))
    }

    pub fn image(&self, name: &str) -> Result<Vec<u8>> {
        let (id, ext) = name.split_once('.').unwrap_or((name, ""));
        if !["png", "jpg", "webp", "bmp"].contains(&ext) { return user("Unexpected image name.") }
        Ok(std::fs::read(self.dir.join("images").join(format!("{}.{ext}", safe(id)?)))?)
    }
}
