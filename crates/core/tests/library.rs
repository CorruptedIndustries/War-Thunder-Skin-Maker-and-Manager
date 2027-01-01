//! Deletion and export only ever run on folders made here. The installed skins are never touched.
use hangar_core::{export::{self, Staging}, skins::{self, Target}, textblk};
use std::fs;

fn library() -> tempfile::TempDir {
    let t = tempfile::tempdir().unwrap();
    for (p, c) in [("A/f_16a.blk", "replace_tex{from:t=\"f_16a_c*\" to:t=\"x.dds\"}"), ("A/x.dds", "dds"), ("Cat/B/mig.blk", ""), ("Cat/C/su.blk", ""), ("Loose/readme.txt", "hi")] {
        let f = t.path().join(p);
        fs::create_dir_all(f.parent().unwrap()).unwrap();
        fs::write(f, c).unwrap();
    }
    t
}

#[test]
fn categories_split_at_skin_folders() {
    let t = library();
    let s = skins::scan(t.path());
    assert_eq!(s.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["A", "Cat/B", "Cat/C", "Loose"]);
    assert_eq!(s[0].vehicles, ["f_16a"]);
}

#[test]
fn ids_cannot_leave_the_library() {
    let t = library();
    for id in ["", "..", "../x", "A/../../x", "C:/Windows", "A\\..", "/A", "A//x"] {
        assert!(skins::locate(t.path(), id).is_err(), "{id} was accepted");
    }
    assert!(skins::file(t.path(), "A", "../Loose/readme.txt").is_err());
    assert!(skins::file(t.path(), "A", "f_16a.blk").is_err(), "only images may be read");
}

#[test]
fn a_changed_folder_stops_the_whole_batch() {
    let t = library();
    let s = skins::scan(t.path());
    let targets: Vec<_> = s[..2].iter().map(|s| Target { id: s.id.clone(), signature: s.signature.clone() }).collect();
    fs::write(t.path().join("Cat/B/new.dds"), "added after the review").unwrap();
    assert!(skins::delete(t.path(), &targets, true).is_err());
    assert!(t.path().join("A").exists() && t.path().join("Cat/B").exists());
    let s = skins::scan(t.path());
    let d = skins::delete(t.path(), &[Target { id: s[0].id.clone(), signature: s[0].signature.clone() }], true).unwrap();
    assert_eq!(d.removed, ["A"]);
    assert!(!t.path().join("A").exists() && t.path().join("Cat/B").exists());
}

#[test]
fn export_round_trip() {
    let (t, data) = (library(), tempfile::tempdir().unwrap());
    let n = 256usize;
    let px: Vec<u8> = (0..n * n).flat_map(|i| [(i % n) as u8, (i / n) as u8, 90, 255]).collect();
    let mut s = Staging::new(data.path()).unwrap();
    s.add("f_16a_c", &px, n, n, false).unwrap();
    assert!(s.add("../evil", &px, n, n, false).is_err());
    let name = s.install(t.path(), "My skin: No. 1!", "f_16a", None).unwrap();
    assert_eq!(name, "My_skin_No_1");
    let blk = fs::read_to_string(t.path().join(&name).join("f_16a.blk")).unwrap();
    assert_eq!(textblk::replacements(&blk)[0].to, "f_16a_c.dds");

    let d = fs::read(t.path().join(&name).join("f_16a_c.dds")).unwrap();
    assert_eq!(&d[84..88], b"DXT1");
    // 256² down to 1² in 8-byte blocks.
    let chain: usize = (0..=8).map(|l| (n >> l).div_ceil(4).pow(2) * 8).sum();
    assert_eq!(d.len(), 128 + chain);
    let back = image::load_from_memory(&d).unwrap().to_rgba8();
    let worst = back.as_raw().iter().zip(&px).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
    assert!(worst <= 12, "worst channel error {worst}");

    // Ours may be replaced; somebody else's folder may not.
    let mut s = Staging::new(data.path()).unwrap();
    s.add("f_16a_c", &px, n, n, false).unwrap();
    s.install(t.path(), "My skin No 1", "f_16a", None).unwrap();
    let mut s = Staging::new(data.path()).unwrap();
    s.add("f_16a_c", &px, n, n, false).unwrap();
    assert!(s.install(t.path(), "A", "f_16a", None).is_err());
    assert!(t.path().join("A/x.dds").exists());
    assert_eq!(fs::read_dir(t.path()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with('.')).count(), 0);
}

#[test]
fn alpha_survives_mips_without_touching_colour() {
    let n = 64usize;
    let px: Vec<u8> = (0..n * n).flat_map(|_| [200, 100, 50, 0]).collect();
    let d = export::dds(&px, n, n, false).unwrap();
    assert_eq!(&d[84..88], b"DXT5");
    let last = &d[d.len() - 16..];
    let c = u16::from_le_bytes([last[8], last[9]]);
    assert!((c >> 11) > 20, "colour under zero alpha went dark in the last mip");
}
