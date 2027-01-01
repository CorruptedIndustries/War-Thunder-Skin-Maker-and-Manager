//! Which user skin the game itself has selected for each vehicle. The game keeps that in plain text beside its other
//! settings, in the player's documents. It is only ever read here.
use dagor::blk::{Block, Value};
use std::{collections::BTreeMap, path::{Path, PathBuf}};

/// Vehicle id (lower case) to the skin's path below UserSkins; empty for the standard paint.
pub type Chosen = BTreeMap<String, String>;

fn places() -> Vec<PathBuf> {
    if let Some(p) = std::env::var_os("HANGAR_SAVES") { return vec![p.into()] }
    [dirs::document_dir().map(|d| d.join("My Games/WarThunder/Saves")), dirs::config_dir().map(|d| d.join("WarThunder/Saves")), dirs::home_dir().map(|d| d.join("My Games/WarThunder/Saves"))].into_iter().flatten().collect()
}

/// The settings of whoever played last.
fn current(saves: &Path) -> Option<PathBuf> {
    let of = |dir: PathBuf| Some(dir.join("production/global.blk")).filter(|p| p.is_file());
    of(saves.join("last")).or_else(|| std::fs::read_dir(saves).ok()?.flatten().filter_map(|e| of(e.path())).max_by_key(|p| p.metadata().and_then(|m| m.modified()).ok()))
}

/// Nothing found, or a file in a shape this does not know, is simply no choice.
pub fn read() -> Chosen {
    places().iter().find_map(|p| std::fs::read(current(p)?).ok()).map(|b| parse(&b)).unwrap_or_default()
}

fn parse(file: &[u8]) -> Chosen {
    let text = String::from_utf8_lossy(file);
    if text.contains("userSkins{") { return from_text(&text) }
    fn find(b: &Block) -> Option<&Block> { b.blocks.iter().find_map(|c| if c.name == "userSkins" { Some(c) } else { find(c) }) }
    let Ok(all) = dagor::blk::parse(file) else { return Chosen::new() };
    find(&all).map(|b| b.params.iter().filter_map(|(k, v)| if let Value::Str(s) = v { Some((k.to_lowercase(), clean(s))) } else { None }).collect()).unwrap_or_default()
}

fn clean(v: &str) -> String { v.replace('\\', "/").trim_matches('/').to_string() }

/// One `vehicle:t="folder/skin"` to a line, up to the closing brace on its own line: folder names may hold braces.
fn from_text(text: &str) -> Chosen {
    text.lines().map(str::trim).skip_while(|l| *l != "userSkins{").skip(1).take_while(|l| *l != "}").filter_map(|l| {
        let (name, value) = l.split_once(":t=")?;
        let value = value.trim().strip_prefix('"')?.strip_suffix('"')?;
        // `~` is the escape sign of these files.
        Some((name.trim().trim_matches('"').to_lowercase(), clean(&value.replace("~~", "~").replace("~\"", "\""))))
    }).collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn as_the_game_writes_it() {
        let t = "version:i=1\r\ncontent{\r\n  a:i=0\r\n\r\n  userSkins{\r\n    f-4ej:t=\"PhantomVeibae/VeibaeFantoms\"\r\n    ki_10_1:t=\"\"\r\n    germ_stug_III:t=\"\u{4e09}{G}/[a] ~~b\"\r\n    \"odd name\":t=\"x\"\r\n  }\r\n\r\n  f-4ej:t=\"no\"\r\n}\r\n";
        let c = super::parse(t.as_bytes());
        assert_eq!(c.len(), 4);
        assert_eq!((c["f-4ej"].as_str(), c["ki_10_1"].as_str(), c["germ_stug_iii"].as_str(), c["odd name"].as_str()), ("PhantomVeibae/VeibaeFantoms", "", "\u{4e09}{G}/[a] ~b", "x"));
        assert!(super::parse(b"\x01\x02 nothing").is_empty());
    }
}
