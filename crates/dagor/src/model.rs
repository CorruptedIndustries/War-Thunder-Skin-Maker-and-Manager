//! DynModel: a vehicle model as rigid parts, each attached to a skeleton node.
use crate::{bad, blk::Block, reader::Reader, Result};

const VDATA_I32: u32 = 0x40;
const VDATA_PACKED_IB: u32 = 0x200;

const USAGE_POS: u32 = 0;
const USAGE_NORM: u32 = 1;
const USAGE_TC: u32 = 3;

#[derive(Debug, Clone, Default)]
pub struct Material {
    /// Shader class, e.g. `dynamic_masked_tank` or `glass`.
    pub class: String,
    pub params: String,
    /// Texture names by slot; slot 0 is the colour texture, slot 2 usually the normal map.
    pub textures: Vec<Option<String>>,
}

#[derive(Debug, Clone)]
pub struct Channel {
    pub ty: u32,
    pub usage: u32,
    pub index: i16,
}

#[derive(Debug)]
pub struct VertexData {
    pub count: usize,
    pub stride: usize,
    pub flags: u32,
    pub channels: Vec<Channel>,
    pub vertices: Vec<u8>,
    pub indices: Vec<u32>,
}

#[derive(Debug, Clone)]
pub struct Elem {
    pub material: usize,
    pub vdata: usize,
    pub first_vertex: usize,
    pub vertices: usize,
    pub first_index: usize,
    pub faces: usize,
    pub base_vertex: i64,
}

#[derive(Debug, Clone)]
pub struct Rigid {
    pub node: String,
    pub elems: Vec<Elem>,
}

#[derive(Debug)]
pub struct Lod {
    pub range: f32,
    pub rigids: Vec<Rigid>,
    pub skins: usize,
}

#[derive(Debug)]
pub struct Model {
    pub materials: Vec<Material>,
    pub vdata: Vec<VertexData>,
    pub lods: Vec<Lod>,
    pub bbox: [[f32; 3]; 2],
    /// Middle of the ball around it, which is not the middle of the box.
    pub middle: [f32; 3],
    /// Packed integer positions are `value * scale + offset`.
    pub pos_scale: [f32; 3],
    pub pos_offset: [f32; 3],
    /// Parts that bend, for people: by level of detail. Their materials and vertices are apart from the others.
    pub skins: Vec<Vec<Skin>>,
    skin_vdata: Vec<VertexData>,
}

/// A part held by several nodes at once.
#[derive(Debug, Default)]
pub struct Skin {
    /// Its own name, which is not one of the nodes that hold it: `track_l`.
    pub node: String,
    pub elems: Vec<Elem>,
    /// The nodes, each with the matrix that takes a vertex into its space (three columns and a place).
    pub bones: Vec<(String, [f32; 12])>,
    /// Which of the bones an elem's vertices mean by their numbers, by material. Empty: all, in order.
    tables: Vec<(usize, Vec<usize>)>,
}

/// One drawable piece with attributes unpacked, still in its node's local space.
#[derive(Debug, Default)]
pub struct Mesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    /// The second and third set of texture coordinates; empty where there is none.
    pub more: [Vec<[f32; 2]>; 2],
    pub indices: Vec<u32>,
}

pub fn parse(data: &[u8], desc: Option<&Block>) -> Result<Model> {
    let mut r = Reader::new(data);
    let res_size = r.u32()? as usize;
    let (tex_n, mat_n, vdata_n, hdr_size) = (r.u32()?, r.u32()?, r.u32()? as usize, r.u32()?);

    let materials = if tex_n == u32::MAX && mat_n == u32::MAX {
        desc.map(materials).unwrap_or_default()
    } else {
        // Older layout with the texture names inline; the material block itself is not needed for painting.
        let n = r.u32()? as usize;
        r.take(n)?;
        Vec::new()
    };

    let vdata = packed_vertex_data(&mut r, hdr_size, vdata_n)?;

    let dump_at = r.pos;
    let dump = Reader::new(r.take(res_size)?);
    let (lods_ofs, lods_n) = dump.tab_at(0)?;
    if lods_n > 16 {
        return bad(format!("implausible LOD count {lods_n} at {dump_at:#x}"));
    }
    let f3 = |at: usize| -> Result<[f32; 3]> { Ok([dump.f32_at(at)?, dump.f32_at(at + 4)?, dump.f32_at(at + 8)?]) };
    let (mut lo, mut hi) = (f3(16)?, f3(28)?);
    let packed = lo.iter().zip(&hi).any(|(a, b)| a > b);
    if packed {
        std::mem::swap(&mut lo, &mut hi);
    }
    // Named bpC254/bpC255 in the engine: the offset comes first, then the multiplier.
    let (pos_offset, pos_scale) = if packed { (f3(40)?, f3(56)?) } else { ([0.; 3], [1.; 3]) };

    let names = node_names(&mut r)?;
    let mut lods = Vec::new();
    for l in 0..lods_n {
        let at = lods_ofs + l * 16;
        let (size, range) = (dump.u32_at(at)? as usize, dump.f32_at(at + 8)?);
        let scene = Reader::new(r.take(size)?);
        let (rig_ofs, rig_n) = scene.tab_at(0)?;
        let (_, skins) = scene.tab_at(16)?;
        let mut rigids = Vec::new();
        for i in 0..rig_n {
            let at = rig_ofs + i * 32;
            let mesh = Reader::new(r.take(scene.u32_at(at)? as usize)?);
            let node = scene.i32_at(at + 24)?;
            let elems = elems(&mesh)?;
            let node = names.iter().find(|(id, _)| *id as i32 == node).map(|(_, n)| n.clone()).unwrap_or_default();
            rigids.push(Rigid { node, elems });
        }
        lods.push(Lod { range, rigids, skins });
    }
    // What bends is an addition: a model whose skins cannot be read still has its rigid parts.
    let (skins, skin_vdata) = if lods.iter().any(|l| l.skins > 0) { skins(&mut r, &lods, &names).unwrap_or_default() } else { Default::default() };
    Ok(Model { materials, vdata, lods, bbox: [lo, hi], middle: std::array::from_fn(|k| (lo[k] + hi[k]) / 2.), pos_scale, pos_offset, skins, skin_vdata })
}

type Skins = (Vec<Vec<Skin>>, Vec<VertexData>);

/// After everything rigid: vertices of their own, then one packed stream with the parts of every level.
fn skins(r: &mut Reader, lods: &[Lod], names: &[(u16, String)]) -> Result<Skins> {
    // Made for graphics cards with more or less room for numbers; the first is for those with most.
    if r.u32()? == 0 { return bad("no skins") }
    r.take(8)?;
    let skip = r.u32()? as usize;
    r.take(skip + 8)?;
    let (count, size) = (r.u32()? as usize, r.u32()?);
    let vdata = packed_vertex_data(r, size, count)?;
    let raw = miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(&r.data[r.pos..], 1 << 26).map_err(|e| crate::Error::Decompress(format!("zlib: {e}")))?;
    let mut z = Reader::new(&raw);
    let mut out = Vec::new();
    for l in lods {
        let own = (0..l.skins).map(|_| z.u32()).collect::<Result<Vec<_>>>()?;
        let sizes = (0..l.skins).map(|_| Ok(z.u64()? as u32)).collect::<Result<Vec<_>>>()?;
        let mut parts = Vec::new();
        for (size, own) in sizes.into_iter().zip(own) {
            let size = if size == u32::MAX { z.u32()? } else { size };
            let d = Reader::new(z.take((size & 0x3fff_ffff) as usize)?);
            let ((org, bones), (tabs, tabs_n), ids, mats) = (d.tab_at(0)?, d.tab_at(16)?, d.u32_at(32)? as usize, d.u32_at(40)? as usize);
            if bones > 1024 || tabs_n > 256 { return bad("implausible skin") }
            let bones = (0..bones).map(|b| {
                let id = d.u16_at(ids + b * 2)?;
                let mut m = [0f32; 12];
                for (k, v) in m.iter_mut().enumerate() { *v = d.f32_at(org + b * 48 + k * 4)? }
                Ok((names.iter().find(|(i, _)| *i == id).map(|(_, n)| n.clone()).unwrap_or_default(), m))
            }).collect::<Result<Vec<_>>>()?;
            let tables = (0..tabs_n).map(|t| { let (at, n) = d.tab_at(tabs + t * 16)?; Ok((d.u32_at(mats + t * 8)? as usize, (0..n).map(|i| Ok(d.u16_at(at + i * 2)? as usize)).collect::<Result<Vec<_>>>()?)) }).collect::<Result<Vec<_>>>()?;
            let node = names.iter().find(|(i, _)| *i as u32 == own).map(|(_, n)| n.clone()).unwrap_or_default();
            parts.push(Skin { node, elems: elem_list(&d, 56)?, bones, tables });
        }
        out.push(parts);
    }
    Ok((out, vdata))
}

pub(crate) fn elems(mesh: &Reader) -> Result<Vec<Elem>> {
    let mut out = elem_list(mesh, 0)?;
    // Without the top bit here the mesh has the older layout, where see-through parts (canopies) are a list of their own.
    if mesh.u32_at(32)? & 0x8000_0000 == 0 {
        out.extend(elem_list(mesh, 16)?);
    }
    Ok(out)
}

pub(crate) fn elem_list(mesh: &Reader, tab: usize) -> Result<Vec<Elem>> {
    let (e_ofs, e_n) = mesh.tab_at(tab)?;
    (0..e_n)
        .map(|e| {
            let at = e_ofs + e * 48;
            let int = |k: usize| mesh.i32_at(at + k);
            Ok(Elem {
                material: int(8)?.max(0) as usize,
                vdata: int(16)?.max(0) as usize,
                first_vertex: int(28)?.max(0) as usize,
                vertices: int(32)?.max(0) as usize,
                first_index: int(36)?.max(0) as usize,
                faces: int(40)?.max(0) as usize,
                base_vertex: int(44)? as i64,
            })
        })
        .collect()
}

/// RendInst: a building or a thing on the ground. One rigid mesh for each level of detail, no skeleton.
pub fn parse_static(data: &[u8], desc: Option<&Block>) -> Result<Model> {
    let mut r = Reader::new(data);
    let res_size = (r.u32()? & 0x00ff_ffff) as usize;
    let (tex_n, mat_n, vdata_n, hdr_size) = (r.u32()?, r.u32()?, r.u32()? as usize, r.u32()?);
    if tex_n != u32::MAX || mat_n != u32::MAX {
        return bad("unsupported kind of static model");
    }
    let vdata = packed_vertex_data(&mut r, hdr_size, vdata_n)?;
    let dump = Reader::new(r.take(res_size)?);
    let (lods_ofs, lods_n) = dump.tab_at(0)?;
    if lods_n > 16 {
        return bad(format!("implausible LOD count {lods_n}"));
    }
    let f3 = |at: usize| -> Result<[f32; 3]> { Ok([dump.f32_at(at)?, dump.f32_at(at + 4)?, dump.f32_at(at + 8)?]) };
    let (bbox, middle) = ([f3(16)?, f3(28)?], f3(40)?);
    let mut lods = Vec::new();
    for l in 0..lods_n {
        let range = dump.f32_at(lods_ofs + l * 16 + 8)?;
        let (size, voxels) = (r.u32()? as usize, r.u32()?);
        let mesh = Reader::new(r.take(size)?);
        let elems = elems(&mesh)?;
        if voxels != 0 {
            let n = r.u32()? as usize;
            r.take(n)?;
        }
        lods.push(Lod { range, rigids: vec![Rigid { node: String::new(), elems }], skins: 0 });
    }
    Ok(Model { materials: desc.map(|d| materials(d)).unwrap_or_default(), vdata, lods, bbox, middle, pos_scale: [1.; 3], pos_offset: [0.; 3], skins: Vec::new(), skin_vdata: Vec::new() })
}

/// The materials of a model, from its block in `riDesc.bin` or `dynModelDesc.bin`.
pub fn materials(desc: &Block) -> Vec<Material> { desc.block("matR").or_else(|| desc.block("mat")).map(|m| materials_in(desc, m)).unwrap_or_default() }

/// The same for its bending parts.
pub fn skin_materials(desc: &Block) -> Vec<Material> { desc.block("matS").map(|m| materials_in(desc, m)).unwrap_or_default() }

fn materials_in(desc: &Block, mats: &Block) -> Vec<Material> {
    let tex: Vec<&str> = desc
        .block("tex")
        .map(|b| b.params.iter().filter_map(|(_, v)| if let crate::blk::Value::Str(s) = v { Some(s.as_str()) } else { None }).collect())
        .unwrap_or_default();
    mats.blocks
        .iter()
        .map(|m| Material {
            class: m.str("cls").unwrap_or_default().into(),
            params: m.str("par").unwrap_or_default().into(),
            textures: (0..16)
                .map(|s| m.int(&format!("t{s}")).and_then(|i| tex.get(i as usize)).map(|s| s.to_string()))
                .collect(),
        })
        .collect()
}

fn node_names(r: &mut Reader) -> Result<Vec<(u16, String)>> {
    let size = r.u32()? as usize;
    let d = Reader::new(r.take(size)?);
    let ((map, n), (ids, ids_n)) = (d.tab_at(0)?, d.tab_at(16)?);
    (0..n.min(ids_n))
        .map(|i| Ok((d.u16_at(ids + i * 2)?, d.cstr_at(d.u32_at(map + i * 8)? as usize)?)))
        .collect()
}

pub(crate) fn vertex_data(raw: &[u8], hdr_size: usize, count: usize) -> Result<Vec<VertexData>> {
    next_vertex_data(&mut Reader::new(raw), hdr_size, count)
}

/// The top bits of the header's size say whether it is packed; very small models are not worth packing.
fn packed_vertex_data(r: &mut Reader, size: u32, count: usize) -> Result<Vec<VertexData>> {
    let len = (size & 0x1fff_ffff) as usize;
    match size >> 30 {
        0 => next_vertex_data(r, len, count),
        3 => vertex_data(&r.packed_block()?, len, count),
        _ => bad("unsupported vertex data compression"),
    }
}

fn next_vertex_data(r: &mut Reader, hdr_size: usize, count: usize) -> Result<Vec<VertexData>> {
    let hdr = Reader::new(r.take(hdr_size)?);
    let (ofs, n) = hdr.tab_at(16)?;
    if n != count {
        return bad(format!("vertex data count {n} != {count}"));
    }
    let mut out = Vec::new();
    for i in 0..n {
        let at = ofs + i * 32;
        let (verts, s, x, mut flags) = (hdr.u32_at(at)? as usize, hdr.u32_at(at + 4)?, hdr.u32_at(at + 8)?, hdr.u32_at(at + 12)?);
        let (stride, idx_size) = ((s & 0xff) as usize, (x & 0x0fff_ffff) as usize);
        let packed = ((s >> 8) | (x >> 28 << 24)) as usize;
        let (d_ofs, d_n) = hdr.tab_at(at + 16)?;
        let channels = (0..d_n)
            .map(|c| {
                let at = d_ofs + c * 12;
                Ok(Channel { ty: hdr.u32_at(at)? >> 16, usage: hdr.u32_at(at + 4)?, index: hdr.i16_at(at + 8)? })
            })
            .collect::<Result<Vec<_>>>()?;
        if verts > 65536 && flags & 0x20 == 0 {
            flags |= VDATA_I32;
        }
        let elem = if flags & VDATA_I32 != 0 { 4 } else { 2 };
        let vertices = r.take(verts * stride)?.to_vec();
        let indices = if flags & VDATA_PACKED_IB != 0 {
            index_sequence(r.take(packed)?, idx_size / elem)?
        } else {
            let b = r.take(idx_size)?;
            if elem == 4 {
                b.chunks_exact(4).map(|c| u32::from_le_bytes(c.try_into().unwrap())).collect()
            } else {
                b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]]) as u32).collect()
            }
        };
        out.push(VertexData { count: verts, stride, flags, channels, vertices, indices });
    }
    Ok(out)
}

/// meshoptimizer's index *sequence* codec (header 0xd0 | version).
fn index_sequence(src: &[u8], count: usize) -> Result<Vec<u32>> {
    if src.len() < 5 || src[0] & 0xf0 != 0xd0 || src[0] & 0x0f > 1 {
        return bad("index sequence header");
    }
    let mut r = Reader::new(&src[1..src.len() - 4]);
    let mut last = [0u32; 2];
    let mut out = Vec::with_capacity(count.min(1 << 24));
    for _ in 0..count {
        let v = r.varint()?;
        let which = (v & 1) as usize;
        let v = v >> 1;
        last[which] = last[which].wrapping_add((v >> 1) ^ (v & 1).wrapping_neg());
        out.push(last[which]);
    }
    if r.pos != r.data.len() {
        return bad("index sequence has trailing data");
    }
    Ok(out)
}

pub(crate) fn channel_size(ty: u32) -> usize {
    match ty {
        2 | 19 | 23 => 12,
        3 | 20 | 24 => 16,
        1 | 7 | 10 | 12 | 16 | 18 | 22 => 8,
        _ => 4,
    }
}

pub(crate) fn half(h: u16) -> f32 {
    let (s, e, m) = ((h >> 15) as u32, ((h >> 10) & 31) as i32, (h & 1023) as f32);
    let v = match e {
        0 => m * 2f32.powi(-24),
        31 => 0.0,
        _ => (1.0 + m / 1024.0) * 2f32.powi(e - 15),
    };
    if s == 1 { -v } else { v }
}

/// Decode one attribute to up to four floats. Normalised types land in 0..1 or -1..1.
pub(crate) fn decode(r: &Reader, at: usize, ty: u32) -> Result<[f32; 4]> {
    let mut o = [0f32; 4];
    match ty {
        0..=3 => for (k, v) in o.iter_mut().enumerate().take(ty as usize + 1) { *v = r.f32_at(at + k * 4)?; },
        // E3DCOLOR is BGRA in memory.
        4 => for (k, b) in [2, 1, 0, 3].into_iter().enumerate() { o[k] = r.u8_at(at + b)? as f32 / 255.; },
        5 => for (k, v) in o.iter_mut().enumerate() { *v = r.u8_at(at + k)? as f32; },
        6 => for (k, v) in o.iter_mut().enumerate().take(2) { *v = r.i16_at(at + k * 2)? as f32; },
        7 => for (k, v) in o.iter_mut().enumerate() { *v = r.i16_at(at + k * 2)? as f32; },
        9 => for (k, v) in o.iter_mut().enumerate().take(2) { *v = (r.i16_at(at + k * 2)? as f32 / 32767.).max(-1.); },
        10 => for (k, v) in o.iter_mut().enumerate() { *v = (r.i16_at(at + k * 2)? as f32 / 32767.).max(-1.); },
        11 => for (k, v) in o.iter_mut().enumerate().take(2) { *v = r.u16_at(at + k * 2)? as f32 / 65535.; },
        12 => for (k, v) in o.iter_mut().enumerate() { *v = r.u16_at(at + k * 2)? as f32 / 65535.; },
        13 | 14 => {
            let v = r.u32_at(at)?;
            for (k, x) in o.iter_mut().enumerate().take(3) {
                let raw = v >> (k * 10) & 1023;
                *x = if ty == 13 { raw as f32 / 1023. } else { ((raw as i32) << 22 >> 22) as f32 / 511. };
            }
        }
        15 => for (k, v) in o.iter_mut().enumerate().take(2) { *v = half(r.u16_at(at + k * 2)?); },
        16 => for (k, v) in o.iter_mut().enumerate() { *v = half(r.u16_at(at + k * 2)?); },
        _ => return bad(format!("vertex type {ty}")),
    }
    Ok(o)
}

impl Model {
    pub fn mesh(&self, e: &Elem) -> Result<Mesh> {
        let Some(vd) = self.vdata.get(e.vdata) else { return bad("vertex data index") };
        Ok(self.unpack(vd, e)?.0)
    }

    /// A bending part in a pose: `at` gives where each node is, in the model's space.
    pub fn posed(&self, s: &Skin, e: &Elem, at: &dyn Fn(&str) -> Option<crate::skeleton::Mat4>) -> Result<Mesh> {
        let Some(vd) = self.skin_vdata.get(e.vdata) else { return bad("vertex data index") };
        let (mut out, from) = self.unpack(vd, e)?;
        let (mut weights, mut bones, mut ofs) = (None, None, 0);
        for c in &vd.channels {
            if c.usage == USAGE_TC && c.ty == 4 { match c.index { 4 => weights = Some(ofs), 5 => bones = Some(ofs), _ => {} } }
            ofs += channel_size(c.ty);
        }
        let (Some(weights), Some(bones)) = (weights, bones) else { return bad("skin without weights") };
        let table = s.tables.iter().find(|t| t.0 == e.material).map(|t| t.1.as_slice()).unwrap_or_default();
        // From the pose it was made in, into a node's space, and out again where that node is now.
        let moves: Vec<Option<[f32; 12]>> = s.bones.iter().map(|(name, org)| at(name).map(|w| std::array::from_fn(|i| { let (c, r) = (i / 3, i % 3); (0..3).map(|k| w[k * 4 + r] * org[c * 3 + k]).sum::<f32>() + if c == 3 { w[12 + r] } else { 0. } }))).collect();
        for (i, v) in from.into_iter().enumerate() {
            let (w, b) = (&vd.vertices[v * vd.stride + weights..][..4], &vd.vertices[v * vd.stride + bones..][..4]);
            let (p, n, mut q, mut m, mut sum) = (out.positions[i], out.normals[i], [0f32; 3], [0f32; 3], 0.);
            for (w, b) in w.iter().zip(b).filter(|(w, _)| **w > 0) {
                let b = if table.is_empty() { *b as usize } else { table.get(*b as usize).copied().unwrap_or(usize::MAX) };
                let Some(Some(t)) = moves.get(b) else { continue };
                let w = *w as f32 / 255.;
                sum += w;
                for k in 0..3 { q[k] += w * (t[k] * p[0] + t[3 + k] * p[1] + t[6 + k] * p[2] + t[9 + k]); m[k] += w * (t[k] * n[0] + t[3 + k] * n[1] + t[6 + k] * n[2]); }
            }
            if sum > 0. {
                let l = m.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
                (out.positions[i], out.normals[i]) = (q.map(|x| x / sum), m.map(|x| x / l));
            }
        }
        Ok(out)
    }

    /// The geometry, and which vertex of the data each of its vertices was.
    fn unpack(&self, vd: &VertexData, e: &Elem) -> Result<(Mesh, Vec<usize>)> {
        let find_nth = |usage: u32, nth: i16| {
            let mut at = 0;
            for c in &vd.channels {
                if c.usage == usage && c.index == nth {
                    return Some((at, c.ty));
                }
                at += channel_size(c.ty);
            }
            None
        };
        let find = |usage: u32| find_nth(usage, 0);
        let more = [find_nth(USAGE_TC, 1), find_nth(USAGE_TC, 2)];
        let Some((p_at, p_ty)) = find(USAGE_POS) else { return bad("mesh has no positions") };
        let (norm, uv) = (find(USAGE_NORM), find(USAGE_TC));

        let range = e.first_index..e.first_index + e.faces * 3;
        let Some(src) = vd.indices.get(range) else { return bad("index range") };
        let r = Reader::new(&vd.vertices);
        let mut out = Mesh::default();
        let mut from = Vec::new();
        let mut remap = std::collections::HashMap::new();
        for &i in src {
            let v = i as i64 + e.base_vertex;
            if v < 0 || v as usize >= vd.count {
                return bad("vertex index out of range");
            }
            let id = match remap.get(&v) {
                Some(&id) => id,
                None => {
                    let at = v as usize * vd.stride;
                    let p = decode(&r, at + p_at, p_ty)?;
                    let float = p_ty <= 3;
                    out.positions.push(std::array::from_fn(|k| if float { p[k] } else { p[k] * self.pos_scale[k] + self.pos_offset[k] }));
                    out.normals.push(match norm {
                        Some((a, ty)) => {
                            let n = decode(&r, at + a, ty)?;
                            // Unsigned encodings store n * 0.5 + 0.5.
                            if matches!(ty, 4 | 12 | 13) { std::array::from_fn(|k| n[k] * 2. - 1.) } else { [n[0], n[1], n[2]] }
                        }
                        None => [0., 1., 0.],
                    });
                    out.uvs.push(match uv {
                        Some((a, ty)) => {
                            let t = decode(&r, at + a, ty)?;
                            // 16-bit texture coordinates are fixed point with 12 fractional bits.
                            if matches!(ty, 6 | 7) { [t[0] / 4096., t[1] / 4096.] } else { [t[0], t[1]] }
                        }
                        None => [0., 0.],
                    });
                    for (list, c) in out.more.iter_mut().zip(&more) {
                        let Some((a, ty)) = *c else { continue };
                        let t = decode(&r, at + a, ty)?;
                        list.push(if matches!(ty, 6 | 7) { [t[0] / 4096., t[1] / 4096.] } else { [t[0], t[1]] });
                    }
                    let id = out.positions.len() as u32 - 1;
                    from.push(v as usize);
                    remap.insert(v, id);
                    id
                }
            };
            out.indices.push(id);
        }
        Ok((out, from))
    }
}
