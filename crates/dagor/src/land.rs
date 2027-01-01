//! The land of a level (`levels/*.bin`): height map, coarse land mesh, land classes with their weights, and the decals
//! (roads, painted lines, slabs, puddles) that lie on it. The game draws all of it from above into one big texture;
//! `Land` holds what that needs, still in the game's own left-handed world.
use crate::{bad, blk::{self, Block}, dxp, model::{channel_size, decode, elems, vertex_data, Elem, VertexData}, reader::{unoodle, unzstd, Reader}, Error, Result};

/// Land classes that can meet in one cell.
pub const MIXED: usize = 7;

#[derive(Debug, Clone, Default)]
pub struct Material {
    /// Shader class: `land_mesh` or `land_mesh_height_decal`.
    pub class: String,
    pub textures: Vec<Option<String>>,
    /// The shader's own settings in the order it declares them, as raw words (some are whole numbers).
    pub vars: Vec<[u32; 4]>,
}

impl Material {
    pub fn real(&self, i: usize) -> Option<f32> { self.vars.get(i).map(|v| f32::from_bits(v[0])) }
    pub fn int(&self, i: usize) -> Option<i32> { self.vars.get(i).map(|v| v[0] as i32) }
    pub fn four(&self, i: usize) -> Option<[f32; 4]> { self.vars.get(i).map(|v| v.map(f32::from_bits)) }
}

/// How much of each land class lies where. Every cell that mixes classes owns one or two square pages of a picture; a page
/// holds three weights as red, green and blue, and the last class of a cell is not stored: it is what the others leave.
#[derive(Debug, Clone)]
pub struct Weights {
    pub mixes: Vec<Mix>,
    /// Pixels a cell takes along one side of its page, inside a border of `BORDER` pixels from its neighbours.
    pub inner: usize,
    pub page: usize,
    pub per_row: usize,
    pub width: usize,
    pub height: usize,
    /// The picture as DXT1 blocks.
    pub blocks: Vec<u8>,
}
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mix { pub classes: Vec<u8>, pub pages: [u16; 2] }
pub const BORDER: usize = 2;

#[derive(Debug, Default)]
struct Cell { land: Vec<Vec<Elem>>, decals: Vec<Elem>, combined: Vec<Elem> }

#[derive(Debug)]
pub struct Land {
    /// Metres along one side of a cell.
    pub cell: f32,
    pub across: [usize; 2],
    /// The number of the first cell in each direction; cell n begins at `n * cell` metres.
    pub origin: [i32; 2],
    pub materials: Vec<Material>,
    pub classes: Vec<(String, Block)>,
    pub weights: Weights,
    /// Packed heights are `value * half + mid`.
    mid: f32,
    half: f32,
    vdata: Vec<VertexData>,
    cells: Vec<Cell>,
}

/// One piece of the land mesh or one decal, in world metres.
#[derive(Debug, Default, Clone)]
pub struct Patch { pub material: usize, pub positions: Vec<[f32; 3]>, pub uvs: Vec<[f32; 2]>, pub opacity: Vec<f32>, pub indices: Vec<u32> }

/// Heights on a regular grid. `at` is the world position of the first one.
#[derive(Debug, Clone)]
pub struct Heights { pub step: f32, pub at: [f32; 2], pub across: [usize; 2], pub min: f32, pub scale: f32, pub of: Vec<u16> }

/// `[u32 length][tag][data]` one after the other from byte 12; the length counts the tag.
pub fn blocks(level: &[u8]) -> Result<Vec<([u8; 4], &[u8])>> {
    let mut r = Reader::new(level);
    if r.take(4)? != b"DBLD" { return bad("not a level") }
    r.pos = 12;
    let mut out = Vec::new();
    while r.pos + 8 <= level.len() {
        let n = (r.u32()? & 0x3fff_ffff) as usize;
        let Some(rest) = n.checked_sub(4) else { break };
        out.push((r.take(4)?.try_into().unwrap(), r.take(rest)?));
    }
    Ok(out)
}

pub fn block<'a>(level: &'a [u8], tag: &[u8; 4]) -> Result<Option<&'a [u8]>> {
    Ok(blocks(level)?.into_iter().find(|b| &b.0 == tag).map(|b| b.1))
}

/// A length, then that many bytes, then up to three more so that the next number is aligned.
fn text(r: &mut Reader) -> Result<String> {
    let n = r.u32()? as usize;
    let s = r.take(n)?;
    r.take((4 - n % 4) % 4)?;
    Ok(String::from_utf8_lossy(s).trim_end_matches('\0').to_string())
}

/// `[u32 length][data]`, without the length.
fn inner<'a>(r: &mut Reader<'a>) -> Result<Reader<'a>> {
    let n = (r.u32()? & 0x3fff_ffff) as usize;
    Ok(Reader::new(r.take(n)?))
}

fn material(h: &Reader, at: usize, textures: &[String]) -> Result<Material> {
    let (vars, n) = h.tab_at(at + 144)?;
    if n > 64 { return bad("implausible land material") }
    Ok(Material {
        class: h.cstr_at(h.u32_at(at + 68)? as usize)?,
        textures: (0..16).map(|k| Ok(textures.get(h.u32_at(at + 80 + k * 4)? as usize).cloned())).collect::<Result<_>>()?,
        vars: (0..n).map(|k| { let v = |i: usize| h.u32_at(vars + k * 16 + i * 4); Ok([v(0)?, v(1)?, v(2)?, v(3)?]) }).collect::<Result<_>>()?,
    })
}

impl Land {
    /// The `lmap` block of a level.
    pub fn parse(data: &[u8]) -> Result<Self> {
        let mut r = Reader::new(data);
        if r.take(4)? != b"lndm" || r.u32()? != 4 { return bad("unsupported land mesh") }
        r.f32()?;
        let cell = r.f32()?;
        let across = [r.u32()? as usize, r.u32()? as usize];
        let origin = [r.i32()?, r.i32()?];
        r.u32()?;
        let base = r.pos;
        let count = across[0].checked_mul(across[1]).filter(|n| (1..=4096).contains(n)).ok_or_else(|| Error::Format("implausible land size".into()))?;
        let (mesh, detail) = (r.u32()? as usize + base, r.u32()? as usize + base);

        r.pos = mesh;
        let (_, mats, vdata_n, hdr) = (r.u32()?, r.u32()? as usize, r.u32()? as usize, r.u32()?);
        if hdr >> 30 != 3 { return bad("unsupported land mesh compression") }
        let names = inner(&mut r)?;
        let (at, n) = names.tab_at(0)?;
        let textures = (0..n).map(|i| names.cstr_at(names.u32_at(at + i * 4)? as usize)).collect::<Result<Vec<_>>>()?;
        let raw = r.packed_block()?;
        let hdr = (hdr & 0x1fff_ffff) as usize;
        let vdata = vertex_data(&raw, hdr, vdata_n)?;
        let h = Reader::new(raw.get(..hdr).ok_or(Error::Eof(hdr))?);
        let (at, n) = h.tab_at(0)?;
        if n != mats { return bad("land material count") }
        let materials = (0..n).map(|i| material(&h, at + i * 168, &textures)).collect::<Result<Vec<_>>>()?;

        let mut all = inner(&mut r)?;
        let mut cells = Vec::with_capacity(count);
        for _ in 0..count {
            let (mut c, mut out) = (inner(&mut all)?, Cell::default());
            let mut lods = inner(&mut c)?;
            while lods.pos + 4 <= lods.data.len() { out.land.push(elems(&inner(&mut lods)?)?); }
            out.decals = elems(&inner(&mut c)?)?;
            out.combined = elems(&inner(&mut c)?)?;
            cells.push(out);
        }
        // The whole land shares one scale for heights, from the boxes of its cells.
        let boxes = inner(&mut all)?;
        let (mut lo, mut hi) = (f32::MAX, f32::MIN);
        for i in 0..count {
            let (a, b) = (boxes.f32_at(i * 24 + 4)?, boxes.f32_at(i * 24 + 16)?);
            if a <= b { lo = lo.min(a); hi = hi.max(b); }
        }
        if lo > hi { (lo, hi) = (0., 0.) }

        r.pos = detail;
        let mut list = inner(&mut r)?;
        let n = list.u32()?;
        let classes = (0..n.min(256)).map(|_| {
            let mut c = inner(&mut list)?;
            let name = text(&mut c)?;
            Ok((name, blk::parse(&c.data[c.pos..]).unwrap_or_default()))
        }).collect::<Result<Vec<_>>>()?;
        let weights = weights(&mut { r }, count)?;
        Ok(Land { cell, across, origin, materials, classes, weights, mid: (lo + hi) / 2., half: (hi - lo) / 2., vdata, cells })
    }

    pub fn cells(&self) -> usize { self.cells.len() }

    /// World position of the corner of cell `i` with the smallest x and z.
    pub fn corner(&self, i: usize) -> [f32; 2] {
        [((i % self.across[0]) as i32 + self.origin[0]) as f32 * self.cell, ((i / self.across[0]) as i32 + self.origin[1]) as f32 * self.cell]
    }

    /// The land itself at one of its levels of detail (0 is the finest).
    pub fn land(&self, cell: usize, lod: usize) -> Result<Vec<Patch>> {
        let lods = &self.cells[cell].land;
        lods.get(lod.min(lods.len().saturating_sub(1))).into_iter().flatten().map(|e| self.patch(cell, e)).collect()
    }

    /// Decals from the lowest to the topmost: the order they are stored in.
    pub fn decals(&self, cell: usize) -> Result<Vec<Patch>> {
        let c = &self.cells[cell];
        c.combined.iter().chain(&c.decals).map(|e| self.patch(cell, e)).collect()
    }

    /// Heights of the land mesh on a regular grid; places it does not cover come out as none.
    pub fn grid(&self, at: [f32; 2], step: f32, across: [usize; 2]) -> Result<Vec<Option<f32>>> {
        let mut out = vec![None; across[0] * across[1]];
        for cell in 0..self.cells.len() {
            for p in self.land(cell, 0)? {
                for t in p.indices.chunks_exact(3) {
                    let [a, b, c] = [0, 1, 2].map(|k| p.positions[t[k] as usize]);
                    // In steps of the grid.
                    let g = |v: [f32; 3]| [(v[0] - at[0]) / step, (v[2] - at[1]) / step];
                    let (ga, gb, gc) = (g(a), g(b), g(c));
                    let area = (gb[0] - ga[0]) * (gc[1] - ga[1]) - (gc[0] - ga[0]) * (gb[1] - ga[1]);
                    if area.abs() < 1e-9 { continue }
                    let range = |k: usize, n: usize| {
                        let (lo, hi) = (ga[k].min(gb[k]).min(gc[k]).ceil().max(0.), ga[k].max(gb[k]).max(gc[k]).floor());
                        if hi < lo { 0..0 } else { lo as usize..(hi as usize + 1).min(n) }
                    };
                    for z in range(1, across[1]) {
                        for x in range(0, across[0]) {
                            let (px, pz) = (x as f32, z as f32);
                            let v = ((px - ga[0]) * (gc[1] - ga[1]) - (gc[0] - ga[0]) * (pz - ga[1])) / area;
                            let w = ((gb[0] - ga[0]) * (pz - ga[1]) - (px - ga[0]) * (gb[1] - ga[1])) / area;
                            if v < -1e-4 || w < -1e-4 || v + w > 1.0001 { continue }
                            out[z * across[0] + x] = Some(a[1] + (b[1] - a[1]) * v + (c[1] - a[1]) * w);
                        }
                    }
                }
            }
        }
        Ok(out)
    }

    fn patch(&self, cell: usize, e: &Elem) -> Result<Patch> {
        let Some(vd) = self.vdata.get(e.vdata) else { return bad("land vertex data index") };
        let Some(src) = vd.indices.get(e.first_index..e.first_index + e.faces * 3) else { return bad("land index range") };
        let find = |usage: u32| {
            let mut at = 0;
            for c in &vd.channels {
                if c.usage == usage && c.index == 0 { return Some((at, c.ty)) }
                at += channel_size(c.ty);
            }
            None
        };
        let Some((p_at, p_ty)) = find(0) else { return bad("land mesh has no positions") };
        let uv = find(3);
        let (r, corner, half) = (Reader::new(&vd.vertices), self.corner(cell), self.cell / 2.);
        let mut out = Patch { material: e.material, ..Default::default() };
        let mut remap = std::collections::HashMap::new();
        for &i in src {
            let v = i as i64 + e.base_vertex;
            if v < 0 || v as usize >= vd.count { return bad("land vertex index out of range") }
            let next = out.positions.len() as u32;
            let id = *remap.entry(v).or_insert(next);
            if id == next {
                let at = v as usize * vd.stride;
                let p = decode(&r, at + p_at, p_ty)?;
                // Whole numbers here mean the same as normalised ones.
                let p = if p_ty == 7 { p.map(|v| (v / 32767.).max(-1.)) } else { p };
                out.positions.push([corner[0] + half + p[0] * half, self.mid + p[1] * self.half, corner[1] + half + p[2] * half]);
                out.opacity.push(p[3].clamp(0., 1.));
                out.uvs.push(match uv { Some((a, ty)) => { let t = decode(&r, at + a, ty)?; [t[0], t[1]] } None => [0.; 2] });
            }
            out.indices.push(id);
        }
        Ok(out)
    }
}

fn weights(r: &mut Reader, count: usize) -> Result<Weights> {
    r.take(8)?;
    let (old, inner) = (r.u32()?, r.u32()? as usize);
    if old != 0 || inner == 0 || inner > 1024 { return bad("unsupported kind of land weights") }
    // A table for older readers, which says there is nothing.
    r.take(count * 4 + MIXED + 8)?;
    let (per_row, pages) = (r.u32()? as usize, r.u32()? as usize);
    let mixes = (0..count).map(|_| {
        let (head, ids) = (r.u32()?, r.take(MIXED + 1)?);
        let n = (head >> 28 & 7) as usize + 1;
        Ok(Mix { classes: ids[..n.min(MIXED)].iter().copied().filter(|&c| c != 0xff).collect(), pages: [(head & 0x3fff) as u16, (head >> 14 & 0x3fff) as u16] })
    }).collect::<Result<Vec<_>>>()?;
    let n = r.u32()? as usize;
    let (t, body) = dxp::single(r.take(n)?)?;
    let page = (inner + 2 * BORDER).next_multiple_of(4);
    if &t.format != b"DXT1" || per_row == 0 || t.width < per_row * page || t.height < pages.div_ceil(per_row) * page { return bad("land weights do not fit their picture") }
    Ok(Weights { mixes, inner, page, per_row, width: t.width, height: t.height, blocks: t.top_level(body)? })
}

impl Heights {
    /// The `\0HM2` block of a level: 8 x 8 blocks, each with a lowest height, a range and one byte for each point.
    pub fn parse(data: &[u8]) -> Result<Self> {
        let mut r = Reader::new(data);
        let (step, min, scale, at) = (r.f32()?, r.f32()?, r.f32()?, [r.f32()?, r.f32()?]);
        let (w, h) = (r.u32()?, r.u32()? & 0x7fff_ffff);
        let (version, w, h) = (w >> 24, (w & 0xff_ffff) as usize, h as usize);
        r.take(16)?;
        if version != 2 || w == 0 || h == 0 || w > 16384 || h > 16384 { return bad(format!("height map version {version}, {w} x {h}")) }
        let kind = r.u32()?;
        let (shift, sub, chunk) = (kind & 0xff, kind >> 8 & 15, (kind & !0xfff) as usize);
        if !(1..=5).contains(&shift) { return bad("height map block size") }
        let (side, bw, bh) = (1usize << shift, w >> shift, h >> shift);
        let (n, points) = (bw * bh, side * side);
        // Coarser ranges for culling follow the first part; they are read past.
        let levels = if sub == 0 { 0 } else { (w >> sub).trailing_zeros() };
        let ranges = ((1usize << (2 * levels)) - 1) / 3 * 16;
        let mut part = |raw: usize| -> Result<Vec<u8>> {
            let head = r.u32()?;
            let body = r.take((head & 0x3fff_ffff) as usize)?;
            let out = if head >> 30 == 2 { unoodle(body, raw)? } else { unzstd(body, raw)? };
            if out.len() < raw { return bad("height map is cut short") }
            Ok(out)
        };
        let (info, mut fine) = if chunk == 0 {
            let mut all = part(n * (4 + points) + ranges)?;
            let mut fine = all.split_off(n * 4);
            fine.truncate(n * points);
            (all, fine)
        } else {
            let info = part(n * 4 + ranges)?;
            let per = (chunk / points).max(1);
            let mut fine = Vec::with_capacity(n * points);
            for from in (0..n).step_by(per) { fine.extend(part(per.min(n - from) * points)?); }
            (info, fine)
        };
        let mut of = vec![0u16; w * h];
        for (b, v) in fine.chunks_exact_mut(points).enumerate() {
            let (low, range) = (u16::from_le_bytes([info[b * 4], info[b * 4 + 1]]) as u32, u16::from_le_bytes([info[b * 4 + 2], info[b * 4 + 3]]) as u32);
            let mut last = 0u8;
            for (k, v) in v.iter_mut().enumerate() {
                last = last.wrapping_add(*v);
                of[((b / bw) * side + k / side) * w + (b % bw) * side + k % side] = (low + (last as u32 * range + 127) / 255) as u16;
            }
        }
        Ok(Heights { step, at, across: [w, h], min, scale: scale / 65535., of })
    }

    pub fn point(&self, x: usize, z: usize) -> f32 {
        self.of[z.min(self.across[1] - 1) * self.across[0] + x.min(self.across[0] - 1)] as f32 * self.scale + self.min
    }

    /// Height between the points, or none outside.
    pub fn height(&self, x: f32, z: f32) -> Option<f32> {
        let (x, z) = ((x - self.at[0]) / self.step, (z - self.at[1]) / self.step);
        if x < 0. || z < 0. || x > (self.across[0] - 1) as f32 || z > (self.across[1] - 1) as f32 { return None }
        let (ix, iz, fx, fz) = (x as usize, z as usize, x.fract(), z.fract());
        let row = |z: usize| self.point(ix, z) * (1. - fx) + self.point(ix + 1, z) * fx;
        Some(row(iz) * (1. - fz) + row(iz + 1) * fz)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(v: &[u32]) -> Vec<u8> { v.iter().flat_map(|v| v.to_le_bytes()).collect() }
    fn f(v: &[f32]) -> Vec<u8> { v.iter().flat_map(|v| v.to_le_bytes()).collect() }
    fn sized(b: Vec<u8>) -> Vec<u8> { [u(&[b.len() as u32]), b].concat() }

    /// One mesh of two triangles over four vertices of the only vertex data there is.
    fn mesh(faces: u32) -> Vec<u8> {
        if faces == 0 { return u(&[0; 10]) }
        u(&[40, 1, 0, 0, 88, 0, 0, 0, 0, 0, /* element */ 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, faces, 0])
    }

    /// A land of one cell, 100 m wide, from (-100, 0), 10 to 30 m high, with one decal and two land classes.
    fn land() -> Vec<u8> {
        let mut head = vec![0u8; 32];
        head[..8].copy_from_slice(&u(&[32, 1]));
        head[16..24].copy_from_slice(&u(&[32 + 168 + 32, 1]));
        let mut material = vec![0u8; 168];
        material[68..72].copy_from_slice(&u(&[32 + 168]));
        material[80..144].copy_from_slice(&u(&[[0, u32::MAX, 1].to_vec(), vec![u32::MAX; 13]].concat()));
        material[144..152].copy_from_slice(&u(&[32 + 168 + 32 + 32 + 24, 3]));
        head.extend(material);
        head.extend(b"land_mesh_height_decal\0\0\0\0\0\0\0\0\0\0");
        head.extend(u(&[4, 16, 12, 0x20, 32 + 168 + 32 + 32, 2, 0, 0]));
        // Four short numbers for the place and how much of it shows, two numbers for the texture.
        head.extend(u(&[10 << 16, 0, 0, 1 << 16, 3, 0]));
        head.extend(u(&[7, 0, 0, 0, 0.5f32.to_bits(), 0, 0, 0, 160, 0, 0, 0]));
        let size = head.len() as u32;
        for (x, y, z, o) in [(-32767i16, -32767i16, -32767i16, 32767i16), (32767, 32767, -32767, 0), (-32767, -32767, 32767, 0), (32767, 32767, 32767, 16384)] {
            for v in [x, y, z, o] { head.extend(v.to_le_bytes()) }
            head.extend(f(&[x as f32, z as f32]));
        }
        for i in [0u16, 1, 2, 2, 1, 3] { head.extend(i.to_le_bytes()) }

        let names = [u(&[16, 2, 0, 0, 24, 31]), b"slab_d\0crack\0".to_vec()].concat();
        let cell = [sized(sized(mesh(2))), sized(mesh(2)), sized(mesh(0))].concat();
        let cells = [sized(cell), sized(f(&[-100., 10., 0., 0., 30., 100., 80.]))].concat();
        let meshes = [u(&[2, 1, 1, size | 0xc000_0000]), sized(names), sized(head), sized(cells)].concat();
        let class = |n: &[u8]| sized([u(&[n.len() as u32]), n.to_vec(), vec![0; (4 - n.len() % 4) % 4]].concat());
        let classes = sized([u(&[2]), class(b"grass"), class(b"stone")].concat());
        let picture = [b"DDSxDXT1".to_vec(), u(&[0, 8 | 8 << 16, 1, 0, 32, 32]), vec![0xff; 32]].concat();
        let weights = [u(&[1, 1, 0, 4, 0]), vec![0; 15], u(&[1, 1, 1 << 28]), vec![0, 1, 255, 255, 255, 255, 255, 0], sized(picture)].concat();
        let detail = 16 + meshes.len() as u32;
        [b"lndm".to_vec(), u(&[4]), f(&[4., 100.]), u(&[1, 1, -1i32 as u32, 0, 0]), u(&[16, detail, 0, 0]), meshes, classes, weights].concat()
    }

    #[test]
    fn a_small_land() {
        let l = Land::parse(&land()).unwrap();
        assert_eq!((l.across, l.origin, l.corner(0)), ([1, 1], [-1, 0], [-100., 0.]));
        assert_eq!(l.classes.iter().map(|c| c.0.as_str()).collect::<Vec<_>>(), ["grass", "stone"]);
        assert_eq!(l.weights.mixes, [Mix { classes: vec![0, 1], pages: [0, 0] }]);
        assert_eq!((l.weights.page, l.weights.blocks.len()), (8, 32));
        let m = &l.materials[0];
        assert_eq!((m.class.as_str(), m.textures[0].as_deref(), m.textures[2].as_deref(), m.textures[1].is_none()), ("land_mesh_height_decal", Some("slab_d"), Some("crack"), true));
        assert_eq!((m.int(2), m.real(1)), (Some(160), Some(0.5)));
        let d = &l.decals(0).unwrap()[0];
        assert_eq!(d.positions, [[-100., 10., 0.], [0., 30., 0.], [-100., 10., 100.], [0., 30., 100.]]);
        assert_eq!((d.opacity[0], d.opacity[1]), (1., 0.));
        assert_eq!(d.indices, [0, 1, 2, 2, 1, 3]);
        // A slope from 10 m to 30 m, read in the middle and past the edge.
        let g = l.grid([-100., 0.], 50., [4, 3]).unwrap();
        assert_eq!(g[4..8], [Some(10.), Some(20.), Some(30.), None]);
    }

    #[test]
    fn a_cut_land_is_an_error() {
        let all = land();
        for n in (0..all.len()).step_by(7) { assert!(Land::parse(&all[..n]).is_err(), "{n}") }
    }

    #[test]
    fn heights_from_blocks() {
        // Two blocks of 2 x 2: the first level, the second a range of 100 whose points are stored as steps.
        let raw = [vec![10, 0, 0, 0], vec![200, 0, 100, 0], vec![0; 4], vec![0, 51, 102, 102]].concat();
        let packed = zstd::encode_all(&raw[..], 3).unwrap();
        let mut b = [f(&[2., -5., 655.35, 100., 200.]), u(&[4 | 2 << 24, 2]), vec![0; 16], u(&[1, packed.len() as u32 | 1 << 30])].concat();
        b.extend(packed);
        let h = Heights::parse(&b).unwrap();
        assert_eq!((h.across, h.of.clone()), ([4, 2], vec![10, 10, 200, 220, 10, 10, 260, 300]));
        assert!((h.point(3, 1) - -2.).abs() < 1e-3);
        assert!((h.height(105., 201.).unwrap() - (-5. + 0.01 * (200. + 220. + 260. + 300.) / 4.)).abs() < 1e-3);
        assert!(h.height(99., 201.).is_none() && h.height(107., 200.).is_none());
        assert!(Heights::parse(&b[..b.len() - 9]).is_err());
    }

    #[test]
    fn blocks_of_a_level() {
        let l = [b"DBLD3x64".to_vec(), u(&[4]), u(&[7]), b"lmapabc".to_vec(), u(&[4]), b"\0END".to_vec()].concat();
        assert_eq!(block(&l, b"lmap").unwrap(), Some(&b"abc"[..]));
        assert_eq!(block(&l, b"none").unwrap(), None);
        assert!(blocks(b"RIFF....").is_err());
    }
}
