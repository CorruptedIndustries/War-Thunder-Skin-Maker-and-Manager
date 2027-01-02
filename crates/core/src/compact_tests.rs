//! Small skins made here, in a folder of their own. The Recycle Bin is another folder beside it.
use super::*;
use std::sync::OnceLock;

/// The same numbers every time.
struct Dice(u64);
impl Dice {
    fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 }
    fn fill(&mut self, n: usize) -> Vec<u8> { (0..n).map(|_| (self.next() >> 24) as u8).collect() }
}

fn header(w: usize, h: usize, levels: usize, code: Option<&[u8; 4]>, bits: u32, masks: [u32; 4]) -> Vec<u8> {
    let mut d = vec![0u8; 128];
    let kind = match (code, masks[3]) { (Some(_), _) => 4, (_, 0) => 0x40, _ => 0x41 };
    for (at, v) in [(4, 124u32), (8, 0xA1007), (12, h as u32), (16, w as u32), (28, levels as u32), (76, 32), (80, kind), (88, bits), (92, masks[0]), (96, masks[1]), (100, masks[2]), (104, masks[3]), (108, 0x40_1008)] { d[at..at + 4].copy_from_slice(&v.to_le_bytes()); }
    d[..4].copy_from_slice(b"DDS ");
    if let Some(c) = code { d[84..88].copy_from_slice(c) }
    d
}
/// Any colours at all in every size, and alpha as given.
fn bc3(w: usize, h: usize, levels: usize, alpha: [u8; 8]) -> Vec<u8> {
    let (mut d, mut dice) = (header(w, h, levels, Some(b"DXT5"), 0, [0; 4]), Dice(77));
    for (w, h) in sizes(w, h, levels) { for _ in 0..w.div_ceil(4) * h.div_ceil(4) { d.extend(alpha); d.extend(dice.fill(8)); } }
    d
}
/// Uncompressed, blue first, as most programs write it.
fn bgra(w: usize, h: usize, px: impl Fn(usize, usize) -> [u8; 4]) -> Vec<u8> {
    let mut d = header(w, h, 1, None, 32, [0xff0000, 0xff00, 0xff, 0xff000000]);
    for y in 0..h { for x in 0..w { let [r, g, b, a] = px(x, y); d.extend([b, g, r, a]); } }
    d
}
fn smooth(x: usize, y: usize) -> [u8; 3] { [(x / 2) as u8, (y / 2) as u8, 90] }
fn decoded(d: &[u8], level: usize) -> Vec<u8> {
    let h = Head::read(d).unwrap();
    let Kind::Blocks(f) = h.kind else { panic!("not packed") };
    let (at, (w, h)) = (128 + weight(f, h.w, h.h, level), sizes(h.w, h.h, h.levels).nth(level).unwrap());
    let mut px = vec![0; w * h * 4];
    f.decompress(&d[at..], w, h, &mut px);
    px
}
fn code(d: &[u8]) -> &[u8] { &d[84..88] }

const SOLID: [u8; 8] = [255, 255, 0, 0, 0, 0, 0, 0];

struct Shelf { _dir: tempfile::TempDir, root: PathBuf, bin: PathBuf }
impl Shelf {
    fn new(files: &[(&str, &[u8])]) -> Shelf {
        let t = tempfile::tempdir().unwrap();
        let s = Shelf { root: t.path().join("UserSkins"), bin: t.path().join("bin"), _dir: t };
        fs::create_dir_all(&s.bin).unwrap();
        fs::create_dir_all(&s.root).unwrap();
        for (name, data) in files { s.put(name, data); }
        s
    }
    fn put(&self, name: &str, data: &[u8]) { let p = self.root.join(name); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, data).unwrap(); }
    fn read(&self, name: &str) -> Vec<u8> { fs::read(self.root.join(name)).unwrap() }
    fn compact(&self) -> Compact { let bin = self.bin.clone(); Compact::with(Box::new(move |p| Ok(fs::rename(p, bin.join(p.file_name().unwrap()))?))) }
    fn plan(&self, c: &Compact) -> Plan { c.plan(&self.root, None, 1).unwrap() }
    /// Every file with its contents.
    fn all(&self) -> Vec<(String, Vec<u8>)> { skins::scan(&self.root).iter().flat_map(|s| s.files.iter().map(|f| { let n = format!("{}/{}", s.id, f.name); let d = self.read(&n); (n, d) }).collect::<Vec<_>>()).collect() }
}
fn targets(p: &Plan) -> Vec<Target> { p.skins.iter().map(|s| Target { id: s.id.clone(), signature: s.signature.clone() }).collect() }
fn named(pairs: &[(&str, &str)]) -> String { textblk::write(&pairs.iter().map(|(f, t)| textblk::Replace { from: f.to_string(), to: t.to_string(), ..Default::default() }).collect::<Vec<_>>()) }

#[test]
fn blocks_decode_the_same_after_recoding() {
    let mut dice = Dice(5);
    let (mut less, mut equal, mut more) = (0, 0, 0);
    for i in 0..200_000 {
        let mut b = SOLID.to_vec();
        b.extend(dice.fill(8));
        // Random ends are hardly ever the same.
        if i % 5 == 0 { let (x, y) = (b[8], b[9]); b[10] = x; b[11] = y; }
        match (b[9], b[8]).cmp(&(b[11], b[10])) { Ordering::Less => less += 1, Ordering::Equal => equal += 1, Ordering::Greater => more += 1 }
        let mut lean = [0u8; 8];
        recode(&b, &mut lean);
        assert_eq!(Format::Bc3.decompress_block(&b), Format::Bc1.decompress_block(&lean), "{b:?}");
        assert_eq!(Format::Bc2.decompress_block(&[&[255; 8], &b[8..]].concat()), Format::Bc1.decompress_block(&lean));
    }
    assert!(less > 1000 && equal > 1000 && more > 1000);
}

#[test]
fn solid_means_every_texel_is_255() {
    let mut dice = Dice(9);
    for i in 0..300_000 {
        let mut b = dice.fill(16);
        // Ends close to 255 and repeated codes, or nearly nothing would be solid.
        if i % 2 == 0 { b[0] = 253 + b[0] % 3; b[1] = 253 + b[1] % 3; }
        if i % 3 != 0 { let c = (dice.next() % 8) * 0o1111111111111111; b[2..8].copy_from_slice(&c.to_le_bytes()[..6]); }
        for (cols, rows) in [(4, 4), (2, 2), (1, 1), (4, 1)] {
            let px = Format::Bc3.decompress_block(&b);
            let all = (0..rows).all(|y| (0..cols).all(|x| px[y * 4 + x][3] == 255));
            let ours = solid_block(Format::Bc3, &b, cols, rows);
            assert!(!ours || all, "{b:?} called solid");
            // Between two ends that are not both 255 it may refuse what one decoder happens to round up.
            if !ours && all { assert!(b[0] != b[1]) }
        }
    }
    assert!(solid_block(Format::Bc2, &[255; 16], 4, 4) && !solid_block(Format::Bc2, &[255, 255, 255, 0x7f, 255, 255, 255, 255], 4, 4));
}

#[test]
fn an_empty_alpha_channel_goes_and_nothing_else_changes() {
    let (body, glass) = (bc3(1024, 512, 11, SOLID), bc3(512, 512, 10, [200, 255, 1, 2, 3, 4, 5, 6]));
    let s = Shelf::new(&[("Cat/A/f_16a.blk", named(&[("f_c", "Body.dds"), ("g_c", "glass.dds")]).as_bytes()), ("Cat/A/body.dds", &body), ("Cat/A/glass.dds", &glass)]);
    let old = SystemTime::now() - Duration::from_secs(90 * 86400);
    fs::File::options().write(true).open(s.root.join("Cat/A/body.dds")).unwrap().set_modified(old).unwrap();
    let c = s.compact();
    let p = s.plan(&c);
    assert_eq!((p.skins.len(), p.skins[0].solid, p.skins[0].plain, p.skins[0].large, p.skins[0].spare), (1, 1, 0, 0, 0));
    assert_eq!(p.skins[0].saves, (body.len() as u64 - 128) / 2);
    let d = c.run(&s.root, &targets(&p), Options::default(), 1).unwrap();
    assert_eq!((d.bytes, d.failed.len(), d.stopped), (p.skins[0].saves, 0, false));
    let new = s.read("Cat/A/body.dds");
    assert_eq!((code(&new), new.len() as u64), (&b"DXT1"[..], body.len() as u64 - d.bytes));
    for level in 0..11 { assert!(decoded(&new, level) == decoded(&body, level), "size {level} changed"); }
    assert!(s.read("Cat/A/glass.dds") == glass);
    // The old file is where it can be brought back from, and the library still sorts the skin by its date.
    assert!(fs::read(s.bin.join("body.dds")).unwrap() == body);
    let off = fs::metadata(s.root.join("Cat/A/body.dds")).unwrap().modified().unwrap().duration_since(old).unwrap_or_else(|e| e.duration());
    assert!(off < Duration::from_secs(2));
    assert!(s.plan(&c).skins.is_empty(), "a second time there is nothing left to do");
}

#[test]
fn colour_under_zero_alpha_survives_in_every_size() {
    // Left half: alpha 0 over strong colour. Multiplying one into the other anywhere would turn it black.
    let px = |x: usize, y: usize| { let [r, g, b] = smooth(x, y); [r, g, 255 - b, if x < 256 { 0 } else { (y / 2) as u8 }] };
    let (data, opaque) = (bgra(512, 512, px), bgra(512, 512, |x, y| { let [r, g, b] = smooth(x, y); [r, g, b, 255] }));
    let s = Shelf::new(&[("A/f.blk", named(&[("f_n", "n.dds"), ("f_c", "c.dds")]).as_bytes()), ("A/n.dds", &data), ("A/c.dds", &opaque)]);
    let c = s.compact();
    let p = s.plan(&c);
    let d = c.run(&s.root, &targets(&p), Options::default(), 1).unwrap();
    assert_eq!((p.skins[0].plain, d.bytes, d.failed.len()), (2, p.skins[0].saves, 0), "{:?}", d.failed);
    let (new, solid) = (s.read("A/n.dds"), s.read("A/c.dds"));
    assert_eq!((code(&new), code(&solid), Head::read(&new).unwrap().levels), (&b"DXT5"[..], &b"DXT1"[..], 10));
    for level in 0..8 {
        let (w, got) = (512usize >> level, decoded(&new, level));
        for (at, want) in [(0, px(0, 256)), (w / 4, px(128, 256))] {
            let t = &got[(w / 2 * w + at) * 4..][..4];
            // The pixel next to the edge in a small size is an average of more of the ramp.
            let near = (256 >> (8 - level)) as i32 + 12;
            for i in 0..4 { assert!((t[i] as i32 - want[i] as i32).abs() <= near, "size {level}, channel {i}: {} for {}", t[i], want[i]); }
        }
    }
}

#[test]
fn an_average_that_multiplies_alpha_in_is_caught() {
    let px = |x: usize, y: usize| { let [r, g, b] = smooth(x, y); [r, g, b, if x < 256 { 0 } else { 255 }] };
    let good: Vec<u8> = (0..512 * 512).flat_map(|i| px(i % 512, i / 512)).collect();
    let bad: Vec<u8> = good.chunks_exact(4).flat_map(|p| { let a = p[3] as u32; [(p[0] as u32 * a / 255) as u8, (p[1] as u32 * a / 255) as u8, (p[2] as u32 * a / 255) as u8, p[3]] }).collect();
    let (fine, top) = (export::packed(&good, 512, 512, true, true).unwrap(), Picture { w: 512, h: 512, px: good.clone() });
    // The largest size is right and the next one comes from multiplied colour.
    let (half, mut broken) = (reduced(&Picture { w: 512, h: 512, px: bad }, 256, 256), fine.clone());
    let small = export::packed(&half.px, 256, 256, true, true).unwrap();
    broken[128 + 512 * 512..].copy_from_slice(&small[128..]);
    let proof = Proof::Close(top);
    assert_eq!(proof.against(&fine), Ok(()));
    assert!(proof.against(&broken).unwrap_err().contains("256 x 256"));
    assert!(proof.against(&fine[..fine.len() - 1]).is_err());
}

#[test]
fn files_with_several_names_are_left_alone_and_counted_once() {
    let body = bc3(512, 512, 10, SOLID);
    let blk = named(&[("f_c", "body.dds")]);
    let s = Shelf::new(&[("A/f.blk", blk.as_bytes()), ("B/f.blk", blk.as_bytes()), ("C/f.blk", blk.as_bytes()), ("A/body.dds", &body), ("C/body.dds", &body)]);
    fs::hard_link(s.root.join("A/body.dds"), s.root.join("B/body.dds")).unwrap();
    let c = s.compact();
    let p = s.plan(&c);
    assert_eq!(p.skins.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["C"]);
    assert_eq!((p.linked, p.linked_files), (body.len() as u64, 2));
    // A file that gets a second name after the review is left alone as well.
    fs::hard_link(s.root.join("C/body.dds"), s.bin.join("elsewhere.dds")).unwrap();
    let d = c.run(&s.root, &targets(&p), Options::default(), 1).unwrap();
    assert_eq!((d.bytes, d.failed.len()), (0, 0));
    assert!(["A", "B", "C"].iter().all(|n| s.read(&format!("{n}/body.dds")) == body));
}

fn png(w: u32, h: u32, bytes: usize) -> Vec<u8> {
    let mut d = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    d.extend(w.to_be_bytes());
    d.extend(h.to_be_bytes());
    d.resize(bytes, 7);
    d
}

#[test]
fn only_clear_leftovers_are_offered_and_only_removed_when_asked() {
    let (body, other) = (bc3(256, 256, 9, [0; 8]), bc3(512, 512, 10, SOLID));
    let mut tga = vec![0u8; 5000];
    tga[12..16].copy_from_slice(&[0, 4, 0, 4]);
    let big = 5 << 20;
    let blk = format!("{}// replace_tex{{ from:t=\"f_c*\" to:t=\"winter.dds\" }}\n", named(&[("f_c", "body.dds"), ("g_c", "parts/wing.dds"), ("h_c", "gone.tga")]));
    let s = Shelf::new(&[
        ("A/f.blk", blk.as_bytes()), ("A/body.dds", &body), ("A/parts/wing.dds", &body),
        // Leftovers, one of them with an empty alpha channel that could go without removing the file.
        ("A/body.psd", b"layers"), ("A/old.dds", &other), ("A/body.tga", &tga), ("A/parts/wing.png", &png(2048, 2048, big)),
        // Kept: another paint a comment names, what a missing name may mean, a screenshot, a preview, notes, a folder nothing uses.
        ("A/winter.dds", &body), ("A/gone.dds", &body), ("A/shot.png", &png(3840, 2160, big)), ("A/preview.png", &png(2048, 2048, big)), ("A/small_c.png", &png(2048, 2048, 9000)),
        ("A/readme.txt", b"hi"), ("A/hangar.json", b"{}"), ("A/wt-live.json", b"{}"), ("A/Without stripes/body.dds", &other),
        // No `.blk` in here names anything.
        ("Sources/empty.blk", b"name:t=\"user\""), ("Sources/body.psd", b"layers"), ("Sources/body.dds", &other), ("Loose/body.psd", b"layers"),
    ]);
    let (c, before) = (s.compact(), s.all());
    let p = s.plan(&c);
    assert_eq!(p.skins.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["A"]);
    let mut names: Vec<_> = p.skins[0].files.iter().map(|f| f.name.as_str()).collect();
    names.sort();
    assert_eq!(names, ["body.psd", "body.tga", "old.dds", "parts/wing.png"]);
    let half = (other.len() as u64 - 128) / 2;
    assert_eq!((p.skins[0].saves, p.skins[0].spare), (half, 6 + 5000 + big as u64 + other.len() as u64 - half));
    assert!(s.all() == before, "looking changes nothing");

    let d = c.run(&s.root, &targets(&p), Options { spare: true, large: false }, 1).unwrap();
    assert_eq!((d.bytes, d.failed.len()), (p.skins[0].saves + p.skins[0].spare, 0));
    let after = s.all();
    assert_eq!(before.iter().filter(|b| !after.contains(b)).map(|b| b.0.as_str()).collect::<Vec<_>>(), ["A/body.psd", "A/body.tga", "A/old.dds", "A/parts/wing.png"]);
    assert!(after.iter().all(|a| before.contains(a)));
}

#[test]
fn a_skin_that_changed_stops_everything() {
    let body = bc3(512, 512, 10, SOLID);
    let blk = named(&[("f_c", "body.dds")]);
    let s = Shelf::new(&[("A/f.blk", blk.as_bytes()), ("A/body.dds", &body), ("B/f.blk", blk.as_bytes()), ("B/body.dds", &body)]);
    let c = s.compact();
    let p = s.plan(&c);
    s.put("B/new.txt", b"added after the review");
    let before = s.all();
    assert!(c.run(&s.root, &targets(&p), Options::default(), 1).unwrap_err().to_string().contains("Nothing was changed"));
    assert!(s.all() == before);
    for id in ["..", "../x", "A/../B", "C:/Windows", ""] { assert!(c.run(&s.root, &[Target { id: id.into(), signature: String::new() }], Options::default(), 1).is_err(), "{id}"); }
}

#[test]
fn stopping_leaves_every_skin_whole() {
    let body = bc3(512, 512, 10, SOLID);
    let blk = named(&[("a_c", "a.dds"), ("b_c", "b.dds")]);
    let s = Shelf::new(&[("A/f.blk", blk.as_bytes()), ("A/a.dds", &body), ("A/b.dds", &body), ("B/f.blk", blk.as_bytes()), ("B/a.dds", &body), ("B/b.dds", &body)]);
    // Somebody presses Stop while the third file is on its way to the bin.
    let (cell, bin) = (Arc::new(OnceLock::<Arc<Compact>>::new()), s.bin.clone());
    let (inner, n) = (cell.clone(), AtomicU64::new(0));
    let c = Arc::new(Compact::with(Box::new(move |p| {
        let i = n.fetch_add(1, Relaxed);
        if i == 2 { inner.get().unwrap().cancel(7) }
        Ok(fs::rename(p, bin.join(i.to_string()))?)
    })));
    let _ = cell.set(c.clone());
    let p = c.plan(&s.root, None, 6).unwrap();
    let d = c.run(&s.root, &targets(&p), Options::default(), 7).unwrap();
    assert!(d.stopped);
    assert_eq!((d.bytes, d.failed.len(), d.skins.iter().map(|s| s.files).collect::<Vec<_>>()), ((body.len() as u64 - 128) / 2 * 3, 0, vec![2, 1]));
    let all = s.all();
    assert_eq!(all.len(), 6, "{:?}", all.iter().map(|a| &a.0).collect::<Vec<_>>());
    assert!(all.iter().filter(|a| a.0.ends_with("dds")).all(|(_, d)| decoded(d, 0) == decoded(&body, 0)));
    // The stop belonged to that job. The next one goes through.
    let p = c.plan(&s.root, None, 8).unwrap();
    assert!(c.plan(&s.root, None, 7).is_err());
    assert_eq!(c.run(&s.root, &targets(&p), Options::default(), 8).unwrap().skins.len(), 1);
}

#[test]
fn what_cannot_be_packed_well_or_replaced_stays_as_it_was() {
    let mut noise = bgra(512, 512, |_, _| [0; 4]);
    let px = Dice(3).fill(512 * 512 * 4);
    noise[128..].copy_from_slice(&px);
    let body = bc3(512, 512, 10, SOLID);
    let s = Shelf::new(&[("A/f.blk", named(&[("f_c", "noise.dds")]).as_bytes()), ("A/noise.dds", &noise), ("B/f.blk", named(&[("f_c", "body.dds")]).as_bytes()), ("B/body.dds", &body)]);
    let before = s.all();
    let refuses = Compact::with(Box::new(|_| user("The Recycle Bin is full.")));
    let d = refuses.run(&s.root, &targets(&s.plan(&refuses)), Options::default(), 1).unwrap();
    assert_eq!((d.bytes, d.failed.len(), d.skins.len()), (0, 2, 0));
    assert!(d.failed.iter().any(|f| f.0 == "A/noise.dds" && f.1.contains("too much detail")) && d.failed.iter().any(|f| f.0 == "B/body.dds" && f.1.contains("Recycle Bin")), "{:?}", d.failed);
    assert!(s.all() == before);
    // The old file is in the bin already when the new one cannot take its name.
    let bin = s.bin.clone();
    let breaks = Compact::with(Box::new(move |p| { fs::rename(p, bin.join("x"))?; Ok(fs::remove_file(beside(p, NEW))?) }));
    let d = breaks.run(&s.root, &targets(&s.plan(&breaks))[1..], Options::default(), 1).unwrap();
    assert_eq!((d.bytes, d.failed.len()), (0, 1));
    assert!(s.all() == before);
}

#[test]
fn large_textures_come_down_to_4096_and_no_further() {
    // A picture as a program would save it, with every size below it.
    let px: Vec<u8> = (0..8192 * 64).flat_map(|i| { let (x, y) = (i % 8192, i / 8192); [(x / 32) as u8, (y * 4) as u8, 90, 255] }).collect();
    let whole = export::packed(&px, 8192, 64, false, false).unwrap();
    let mut stale = whole.clone();
    // The smaller sizes of another picture.
    let second = 128 + Format::Bc1.compressed_size(8192, 64);
    stale[second..].fill(0);
    let right = export::packed(&reduced(&Picture { w: 8192, h: 64, px: px.clone() }, 4096, 32).px, 4096, 32, false, false).unwrap();
    let plain = bgra(8192, 64, |x, y| [(x / 32) as u8, (y * 4) as u8, 90, 255]);
    let names = ["a_c", "b_c", "c_c", "d_c"];
    let s = Shelf::new(&[("A/f.blk", named(&names.map(|n| (n, [n, ".dds"].concat())).each_ref().map(|(a, b)| (*a, b.as_str()))).as_bytes()), ("A/a_c.dds", &whole), ("A/b_c.dds", &stale), ("A/c_c.dds", &right), ("A/d_c.dds", &plain)]);
    let c = s.compact();
    let p = s.plan(&c);
    assert_eq!((p.skins[0].wide, p.skins[0].plain), (3, 1));
    // Without the switch only the uncompressed one changes, and keeps its size.
    let d = c.run(&s.root, &targets(&p), Options::default(), 1).unwrap();
    assert_eq!((d.bytes, d.failed.len()), (p.skins[0].saves, 0), "{:?}", d.failed);
    assert_eq!(Head::read(&s.read("A/d_c.dds")).unwrap().w, 8192);
    assert!(s.read("A/a_c.dds") == whole);

    let p = s.plan(&c);
    let d = c.run(&s.root, &targets(&p), Options { large: true, spare: false }, 1).unwrap();
    assert_eq!((d.bytes, d.failed.len(), p.skins[0].saves), (p.skins[0].large, 0, 0), "{:?}", d.failed);
    for n in ["a_c", "b_c", "c_c", "d_c"] { let h = Head::read(&s.read(&format!("A/{n}.dds"))).unwrap(); assert_eq!((h.w, h.h, h.levels), (4096, 32, 13), "{n}"); }
    assert!(s.read("A/a_c.dds")[128..] == whole[second..], "sizes that are already there are kept as they are");
    assert!(s.read("A/b_c.dds")[128..].iter().any(|b| *b != 0) && s.read("A/c_c.dds") == right);
    assert!(s.plan(&c).skins.is_empty());
}

#[test]
fn a_run_that_was_cut_off_is_put_right() {
    let body = bc3(512, 512, 10, SOLID);
    let s = Shelf::new(&[("A/f.blk", named(&[("a_c", "a.dds"), ("b_c", "b.dds")]).as_bytes()), ("A/a.dds.compact-old", &body), ("A/a.dds.compact-new", b"half"), ("A/b.dds", &body), ("A/b.dds.compact-new", b"half a file")]);
    let c = s.compact();
    c.run(&s.root, &targets(&s.plan(&c)), Options::default(), 1).unwrap();
    assert_eq!(s.all().iter().map(|a| a.0.as_str()).collect::<Vec<_>>(), ["A/a.dds", "A/b.dds", "A/f.blk"]);
    assert!(s.read("A/a.dds") == body);
}

#[cfg(windows)]
#[test]
fn links_are_never_followed() {
    let body = bc3(512, 512, 10, SOLID);
    let blk = named(&[("f_c", "body.dds"), ("g_c", "more/body.dds")]);
    let s = Shelf::new(&[("A/f.blk", blk.as_bytes()), ("A/body.dds", &body)]);
    let away = s.bin.join("away");
    fs::create_dir(&away).unwrap();
    fs::write(away.join("body.dds"), &body).unwrap();
    let c = s.compact();
    let p = s.plan(&c);
    assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(s.root.join("A").join("more")).arg(&away).output().unwrap().status.success());
    assert!(s.plan(&c).skins.is_empty(), "a skin with a link in it is not touched");
    assert!(c.run(&s.root, &targets(&p), Options::default(), 1).unwrap_err().to_string().contains("linked"));
    assert!(s.read("A/body.dds") == body && fs::read(away.join("body.dds")).unwrap() == body);
}
