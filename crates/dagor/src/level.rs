//! A location (`levels/*.bin`): a container of tagged blocks. Read here: what stands where, the names it asks for, and the container itself.
use crate::{bad, reader::Reader, Result};

/// The blocks of the file in order, as `(tag, data)`. Padding zeros in tags are dropped: `\0HM2` is `HM2`.
pub fn blocks(file: &[u8]) -> Result<Vec<(String, &[u8])>> {
    let mut r = Reader::new(file);
    if r.take(8)? != b"DBLD3x64" { return bad("not a location of the kind this reads") }
    r.u32()?;
    let mut out = Vec::new();
    while r.pos + 8 <= file.len() {
        let len = (r.u32()? & 0x3fff_ffff) as usize;
        if len < 4 { return bad("block without a tag") }
        let b = r.take(len)?;
        let tag = String::from_utf8_lossy(&b[..4]).trim_matches('\0').to_string();
        if tag == "END" { break }
        out.push((tag, &b[4..]));
    }
    Ok(out)
}

/// Three columns and a place, column after column, in the game's own left-handed world.
pub type Matrix = [f32; 12];

#[derive(Debug, Clone, Default)]
pub struct Pool {
    pub name: String,
    pub places: Vec<Matrix>,
    /// The two ends of the tint each one gets a random share of, as stored (0xAARRGGBB); 0x80808080 leaves it as it is.
    pub tint: [u32; 2],
    /// Trees and other things that only have a place and a size; the game turns them to one of a few directions.
    pub upright: bool,
}

/// One layer of placed objects.
#[derive(Debug, Default)]
pub struct Layer {
    pub pools: Vec<Pool>,
    /// Names of the rules by which the game scatters more of them (woods, grass) from a drawn mask.
    pub classes: Vec<String>,
    /// Where the grid starts, how many cells it has, how wide one is.
    pub origin: [f32; 2],
    pub cells: [usize; 2],
    pub cell: f32,
}

const SUB: usize = 64;

struct Counter { pool: usize, count: usize }

/// `RIGz`: for every layer a packed table, then the packed places cell by cell.
pub fn placed(rigz: &[u8]) -> Result<Vec<Layer>> {
    let mut r = Reader::new(rigz);
    let mut out = Vec::new();
    while r.pos + 160 < rigz.len() {
        let table = r.packed_block()?;
        let places = r.u32()? & 0x3fff_ffff;
        out.push(layer(&table, r.take(places as usize)?)?);
    }
    Ok(out)
}

fn layer(raw: &[u8], data: &[u8]) -> Result<Layer> {
    let all = Reader::new(raw);
    let d = Reader::new(all.slice(4, all.u32_at(0)? as usize)?);
    let (cells, cells_n) = d.tab_at(8)?;
    let (w, h) = (d.i32_at(24)?.max(0) as usize, d.i32_at(28)?.max(0) as usize);
    let (grid, flags, extra) = (d.i16_at(32)? as f32, d.u8_at(34)?, d.u8_at(35)? as usize);
    let (classes, classes_n) = d.tab_at(48)?;
    let (x0, z0, step) = (d.f32_at(64)?, d.f32_at(68)?, d.f32_at(112)?);
    let (pools, pools_n) = d.tab_at(128)?;
    if cells_n > 1 << 20 || pools_n > 65536 || classes_n > 4096 || w.checked_mul(h) != Some(cells_n) { return bad("implausible table of placed objects") }
    let size = grid * step;

    let mut out = Layer { origin: [x0, z0], cells: [w, h], cell: size, ..Default::default() };
    for i in 0..classes_n { out.classes.push(d.cstr_at(d.u32_at(classes + i * 32)? as usize)?) }
    // Seeds take room only where a pool uses them.
    let mut kinds = Vec::new();
    for i in 0..pools_n {
        let at = pools + i * 32;
        let bits = d.u32_at(at + 24)?;
        kinds.push((bits & 1 != 0, bits & 2 != 0, bits & 4 != 0 && extra != 0, d.i32_at(at + 28)?.max(1)));
        out.pools.push(Pool { name: d.cstr_at(d.u32_at(at + 8)? as usize)?, tint: [d.u32_at(at + 16)?, d.u32_at(at + 20)?], upright: bits & 1 != 0, places: Vec::new() });
    }

    let counter = |at: usize| -> Result<Counter> {
        if flags & 1 != 0 { return Ok(Counter { pool: d.u32_at(at)? as usize, count: d.u32_at(at + 4)? as usize }) }
        let v = d.u32_at(at)? as usize;
        Ok(Counter { pool: (v & 1023) | (v >> 30) << 10, count: v >> 10 & 0xf_ffff })
    };
    let wide = if flags & 1 != 0 { 8 } else { 4 };
    for c in 0..cells_n {
        let at = cells + c * 552;
        let (low, tall, ofs) = (d.i16_at(at + 24)? as f32, d.i16_at(at + 26)? as f32, d.i32_at(at + 28)?);
        if ofs < 0 { continue }
        let mut counters = Vec::new();
        for s in 0..SUB {
            let (a, b) = (d.u32_at(at + 32 + s * 8)? as usize, d.u32_at(at + 40 + s * 8)? as usize);
            if b < a || (b - a) % wide != 0 { return bad("order of placed objects") }
            for p in (a..b).step_by(wide) { counters.push(counter(p)?) }
        }
        let mut p = Reader::new(data);
        p.pos = ofs as usize;
        let body = p.packed_block()?;
        // Places are kept in 16 or in 32 bits; nothing says which but the length.
        let bytes = |long: bool| -> Result<usize> {
            counters.iter().map(|c| {
                let k = kinds.get(c.pool).ok_or_else(|| crate::Error::Format("placed object without a name".into()))?;
                c.count.checked_mul(if k.0 { 8 } else if long { 48 } else { 24 } + if k.2 { 0 } else { 4 * extra }).ok_or(crate::Error::Eof(at))
            }).sum()
        };
        let long = match body.len() {
            n if n == bytes(false)? => false,
            n if n == bytes(true)? => true,
            n => return bad(format!("{n} bytes of places where {} are due", bytes(false)?)),
        };
        let from = [x0 + (c % w) as f32 * size, low, z0 + (c / w) as f32 * size];
        let span = [size, if tall != 0. { tall } else { 8192. }, size];
        let mut b = Reader::new(&body);
        for c in counters {
            let (upright, palette, no_seed, turns) = kinds[c.pool];
            for _ in 0..c.count {
                let m = if upright {
                    let at: [f32; 3] = std::array::from_fn(|k| b.i16_at(b.pos + k * 2).unwrap_or(0) as f32 / 32767. * span[k] + from[k]);
                    let s = b.u16_at(b.pos + 6)?;
                    b.take(8)?;
                    let (scale, turn) = if palette { ((s & !7) as f32 / 256., (s & 7) as f32 / turns as f32 * std::f32::consts::TAU) } else { (s as i16 as f32 / 256., 0.) };
                    let (sin, cos) = turn.sin_cos();
                    [cos * scale, 0., sin * scale, 0., scale, 0., -sin * scale, 0., cos * scale, at[0], at[1], at[2]]
                } else {
                    let mut v = [0f32; 12];
                    for x in &mut v { *x = if long { b.i32()? as f32 / 65536. } else { b.i16()? as f32 } }
                    // Rows in the file, columns here.
                    std::array::from_fn(|i| { let (col, row) = (i / 3, i % 3); let x = v[row * 4 + col]; if col < 3 { x / 256. } else { x / 32767. * span[row] + from[row] } })
                };
                if !no_seed { b.take(4 * extra)?; }
                if m[..9].iter().any(|x| *x != 0.) { out.pools[c.pool].places.push(m) }
            }
        }
    }
    Ok(out)
}

/// `RqRL`: the names of everything the location asks for.
pub fn names(rqrl: &[u8]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for w in rqrl.split(|b| *b == 0) { if w.len() > 2 && w.iter().all(|c| c.is_ascii_graphic()) { out.push(String::from_utf8_lossy(w).into_owned()) } }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(tag: Option<&[u8; 4]>, data: &[u8]) -> Vec<u8> {
        let mut b = ((data.len() + tag.map_or(0, |_| 4)) as u32).to_le_bytes().to_vec();
        if let Some(t) = tag { b.extend(t) }
        b.extend(data);
        b
    }

    /// One cell of 512 m that starts at (-512, 100): a crate given by its whole matrix, with a seed; and two trees that turn in thirds.
    fn tiny(wide: bool) -> Vec<u8> {
        let mut d = vec![0u8; 160 + 552 + 64 + 40];
        let mut put = |at: usize, v: &[u8]| d[at..at + v.len()].copy_from_slice(v);
        let (cell, pools, text, counters) = (160u32, 712u32, 776u32, 792u32);
        for (at, v) in [(8, cell), (12, 1), (24, 1), (28, 1), (128, pools), (132, 2)] { put(at, &v.to_le_bytes()) }
        put(32, &8i16.to_le_bytes());
        put(34, &[wide as u8, 1]);
        for (at, v) in [(64, -512f32), (68, 100.), (112, 64.)] { put(at, &v.to_le_bytes()) }
        // Low end and height of the cell; its places start 4 bytes in.
        put(160 + 24, &10i16.to_le_bytes()); put(160 + 26, &100i16.to_le_bytes()); put(160 + 28, &4i32.to_le_bytes());
        let size = if wide { 8 } else { 4 };
        // The crate lies in the first of the 64 parts, the trees in the last.
        for s in 0..65u32 { put(160 + 32 + s as usize * 8, &(counters + if s == 0 { 0 } else if s < 64 { size } else { size * 2 }).to_le_bytes()) }
        put(712 + 8, &text.to_le_bytes()); put(712 + 16, &0x80808080u32.to_le_bytes()); put(712 + 20, &0x80808080u32.to_le_bytes());
        put(744 + 8, &(text + 6).to_le_bytes()); put(744 + 24, &7u32.to_le_bytes()); put(744 + 28, &3i32.to_le_bytes());
        put(776, b"crate\0tree\0");
        for (i, (pool, count)) in [(0u32, 1u32), (1, 2)].into_iter().enumerate() {
            let at = counters as usize + i * size as usize;
            if wide { put(at, &pool.to_le_bytes()); put(at + 4, &count.to_le_bytes()) } else { put(at, &(pool | count << 10).to_le_bytes()) }
        }
        let mut table = (d.len() as u32).to_le_bytes().to_vec();
        table.extend(d);
        let mut places = Vec::new();
        // Twice as large, turned so that its x looks along z; in the middle of the cell, half way up.
        for v in [0i16, 0, -512, 16384, 0, 512, 0, 16384, 512, 0, 0, 16384] { places.extend(v.to_le_bytes()) }
        places.extend(77u32.to_le_bytes());
        for (x, turn) in [(0i16, 1i16), (32767, 2)] { for v in [x, 0, 0, (384 & !7) | turn] { places.extend(v.to_le_bytes()) } }
        let mut all = vec![0; 4];
        all.extend(block(None, &places));
        let mut rig = block(None, &table);
        rig.extend(block(None, &all));
        rig
    }

    #[test]
    fn finds_what_was_placed() {
        for wide in [false, true] {
            let l = placed(&tiny(wide)).unwrap();
            assert_eq!((l.len(), l[0].cell, l[0].origin), (1, 512., [-512., 100.]));
            let [crate_, tree] = &l[0].pools[..] else { panic!() };
            assert_eq!((&crate_.name[..], crate_.places.len(), crate_.upright), ("crate", 1, false));
            let near = |a: &[f32], b: &[f32]| assert!(a.iter().zip(b).all(|(x, y)| (x - y).abs() < 0.02), "{a:?} {b:?}");
            near(&crate_.places[0], &[0., 0., 2., 0., 2., 0., -2., 0., 0., -256., 60., 356.]);
            assert_eq!((&tree.name[..], tree.places.len(), tree.upright), ("tree", 2, true));
            let third = std::f32::consts::TAU / 3.;
            near(&tree.places[0], &[1.5 * third.cos(), 0., 1.5 * third.sin(), 0., 1.5, 0., -1.5 * third.sin(), 0., 1.5 * third.cos(), -512., 10., 100.]);
            near(&tree.places[1][9..], &[0., 10., 100.]);
        }
    }

    #[test]
    fn container() {
        let mut f = b"DBLD3x64\0\0\0\0".to_vec();
        f.extend(block(Some(b"\0SCN"), &[1, 2, 3]));
        f.extend(block(Some(b"RqRL"), b"\x02\0\0\0gas_deflector_a\0tree\0"));
        let b = blocks(&f).unwrap();
        assert_eq!(b.iter().map(|b| (b.0.as_str(), b.1.len())).collect::<Vec<_>>(), [("SCN", 3), ("RqRL", 25)]);
        assert_eq!(names(b[1].1), ["gas_deflector_a", "tree"]);
        assert!(blocks(b"DBLD2x64\0\0\0\0").is_err());
    }

    #[test]
    fn broken_files_are_refused() {
        let good = tiny(false);
        for cut in [10, 200, good.len() - 5] { assert!(placed(&good[..cut]).map_or(true, |l| l.iter().all(|l| l.pools.iter().all(|p| p.places.is_empty())))) }
        // A pool number that does not exist.
        let mut bad = good.clone();
        bad[8 + 792] = 0xff;
        assert!(placed(&bad).is_err());
    }
}
