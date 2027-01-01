//! Finding the War Thunder install.
use crate::{user, Result};
use std::path::{Path, PathBuf};

fn is_game(p: &Path) -> bool {
    p.join("aces.vromfs.bin").is_file() && p.join("content").is_dir()
}

/// Accepts the game folder, or its UserSkins folder.
pub fn check(path: &str) -> Result<PathBuf> {
    let p = PathBuf::from(path.trim().trim_matches('"'));
    let p = if p.file_name().is_some_and(|n| n.eq_ignore_ascii_case("userskins")) { p.parent().unwrap_or(&p).to_path_buf() } else { p };
    if is_game(&p) {
        Ok(p)
    } else {
        user("That is not a War Thunder folder. Choose the folder that contains aces.vromfs.bin.")
    }
}

fn steam_roots() -> Vec<PathBuf> {
    let mut v = Vec::new();
    #[cfg(windows)]
    {
        use winreg::{enums::*, RegKey};
        for (hive, key) in [(HKEY_CURRENT_USER, r"Software\Valve\Steam"), (HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam")] {
            if let Ok(k) = RegKey::predef(hive).open_subkey(key) {
                for n in ["SteamPath", "InstallPath"] {
                    if let Ok(s) = k.get_value::<String, _>(n) {
                        v.push(PathBuf::from(s));
                    }
                }
            }
        }
    }
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        v.extend([home.join(".local/share/Steam"), home.join(".steam/steam"), home.join(".var/app/com.valvesoftware.Steam/.local/share/Steam")]);
    }
    v
}

pub fn discover() -> Vec<PathBuf> {
    let mut libs = steam_roots();
    for root in libs.clone() {
        if let Ok(vdf) = std::fs::read_to_string(root.join("steamapps/libraryfolders.vdf")) {
            libs.extend(vdf.lines().filter_map(|l| l.trim().strip_prefix("\"path\"")).map(|s| PathBuf::from(s.trim().trim_matches('"').replace("\\\\", "\\"))));
        }
    }
    let mut c: Vec<PathBuf> = libs.iter().map(|l| l.join("steamapps/common/War Thunder")).collect();
    for var in ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(b) = std::env::var_os(var).map(PathBuf::from) {
            c.extend([b.join("WarThunder"), b.join("War Thunder"), b.join("Gaijin/War Thunder")]);
        }
    }
    if cfg!(windows) {
        for l in 'C'..='Z' {
            for d in ["War Thunder", "WarThunder", "Games/War Thunder", "Games/WarThunder", "SteamLibrary/steamapps/common/War Thunder"] {
                c.push(PathBuf::from(format!("{l}:/{d}")));
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    c.into_iter().filter(|p| is_game(p)).filter(|p| seen.insert(p.canonicalize().unwrap_or_else(|_| p.clone()))).collect()
}
