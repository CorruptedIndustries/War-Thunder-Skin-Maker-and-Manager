//! DxP: a pack of DDSx textures.
use crate::{bad, reader::{unoodle, unzstd, Reader}, Result};

#[derive(Debug, Clone)]
pub struct Texture {
    pub name: String,
    pub format: [u8; 4],
    pub flags: u32,
    pub width: usize,
    pub height: usize,
    pub levels: usize,
    pub hq_levels: usize,
    pub mem_size: usize,
    pub offset: usize,
    pub size: usize,
}

/// Bytes needed from the start of the file to read the directory. `head` needs 16 bytes.
pub fn directory_len(head: &[u8]) -> Result<usize> {
    let r = Reader::new(head);
    if r.slice(0, 4)? != b"DxP2" {
        return bad("not a DxP2 pack");
    }
    Ok(r.u32_at(12)? as usize + 16)
}

pub fn directory(data: &[u8]) -> Result<Vec<Texture>> {
    let r = Reader::new(data);
    if r.slice(0, 4)? != b"DxP2" {
        return bad("not a DxP2 pack");
    }
    let count = r.u32_at(8)? as usize;
    let (names, heads, recs) = (r.u32_at(16)? as usize + 16, r.u32_at(32)? as usize + 16, r.u32_at(48)? as usize + 16);
    (0..count)
        .map(|i| {
            let (h, rec) = (heads + i * 32, recs + i * 24);
            Ok(Texture {
                name: r.cstr_at(r.u32_at(names + i * 8)? as usize + 16)?.trim_end_matches('*').to_string(),
                format: r.slice(h + 4, 4)?.try_into().unwrap(),
                flags: r.u32_at(h + 8)?,
                width: r.u16_at(h + 12)? as usize,
                height: r.u16_at(h + 14)? as usize,
                levels: r.u8_at(h + 16)? as usize,
                hq_levels: r.u8_at(h + 17)? as usize,
                mem_size: r.u32_at(h + 24)? as usize,
                offset: r.u32_at(rec + 12)? as usize,
                size: r.u32_at(rec + 16)? as usize,
            })
        })
        .collect()
}

/// A texture in a file of its own: the same 32-byte header, then the packed levels.
pub fn single(data: &[u8]) -> Result<(Texture, &[u8])> {
    let r = Reader::new(data);
    if r.slice(0, 4)? != b"DDSx" {
        return bad("not a DDSx texture");
    }
    let t = Texture {
        name: String::new(),
        format: r.slice(4, 4)?.try_into().unwrap(),
        flags: r.u32_at(8)?,
        width: r.u16_at(12)? as usize,
        height: r.u16_at(14)? as usize,
        levels: r.u8_at(16)? as usize,
        hq_levels: r.u8_at(17)? as usize,
        mem_size: r.u32_at(24)? as usize,
        offset: 32,
        size: data.len() - 32,
    };
    let size = (r.u32_at(28)? as usize).min(t.size);
    Ok((t, &data[32..32 + size]))
}

impl Texture {
    pub fn is_blocks(&self) -> bool {
        self.format[3] != 0
    }

    pub fn block_bytes(&self) -> usize {
        if matches!(&self.format, b"DXT1" | b"ATI1" | b"BC4 ") { 8 } else { 16 }
    }

    /// Stored as changes to another texture (`base_name`), which `apply_to` needs.
    pub fn is_paired(&self) -> bool {
        self.flags & 0x2_0000 != 0
    }

    /// `name*?u01sother` in a pack means: paired with `other`.
    pub fn base_name(&self) -> Option<&str> {
        self.name.split_once('?')?.1.get(3..)?.strip_prefix('s').filter(|s| !s.is_empty())
    }

    fn blocks_len(&self) -> usize {
        self.width.div_ceil(4) * self.height.div_ceil(4) * self.block_bytes()
    }

    fn unpack(&self, packed: &[u8]) -> Result<Vec<u8>> {
        match self.flags >> 29 {
            0 => Ok(packed.to_vec()),
            1 => unzstd(packed, self.mem_size),
            3 => unoodle(packed, self.mem_size),
            c => bad(format!("texture compression {c}")),
        }
    }

    /// Rebuild a paired texture from its base's top level: a bitmap of changed blocks, then deltas for those blocks.
    pub fn apply_to(&self, packed: &[u8], base: &[u8], base_format: [u8; 4]) -> Result<Vec<u8>> {
        let raw = self.unpack(packed)?;
        let mut r = Reader::new(&raw);
        r.take(12)?; // mip filter parameters
        let (total, size) = (self.blocks_len() / self.block_bytes(), self.block_bytes());
        let base_size = if &base_format == b"DXT1" { 8 } else { 16 };
        if base.len() != total * base_size {
            return bad(format!("{}: its base texture has another size", self.name));
        }
        let mut out = vec![0u8; total * size];
        for (o, b) in out.chunks_exact_mut(size).zip(base.chunks_exact(base_size)) {
            o[size - 8..].copy_from_slice(&b[base_size - 8..]);
            if size == 16 {
                o[..8].copy_from_slice(if base_size == 16 { &b[..8] } else { &[255, 255, 0, 0, 0, 0, 0, 0] });
            }
        }
        let empty = r.u32()? as usize;
        let changed: Vec<usize> = match empty {
            0 => (0..total).collect(),
            n if n == total => Vec::new(),
            _ => {
                let map = Reader::new(r.take(total.div_ceil(32) * 4)?);
                (0..total).filter(|i| map.data[i / 8] >> (i % 8) & 1 == 1).collect()
            }
        };
        if size == 16 {
            for &i in &changed {
                let d = r.take(8)?;
                let o = &mut out[i * 16..i * 16 + 8];
                if base_size == 16 {
                    for k in 0..8 {
                        o[k] = if k < 2 { o[k].wrapping_add(d[k]) } else { o[k] ^ d[k] };
                    }
                } else {
                    o.copy_from_slice(d);
                }
            }
        }
        // 5:6:5 endpoints add up per channel, without carrying into the next one.
        let add = |a: u16, b: u16| (a & 31).wrapping_add(b & 31) & 31 | ((a >> 5 & 63) + (b >> 5 & 63) & 63) << 5 | ((a >> 11) + (b >> 11) & 31) << 11;
        for &i in &changed {
            let d = r.take(8)?;
            let o = &mut out[i * size + size - 8..i * size + size];
            for k in [0, 2] {
                let v = add(u16::from_le_bytes([o[k], o[k + 1]]), u16::from_le_bytes([d[k], d[k + 1]]));
                o[k..k + 2].copy_from_slice(&v.to_le_bytes());
            }
            for k in 4..8 {
                o[k] ^= d[k];
            }
        }
        Ok(out)
    }

    /// Every size the pack holds, largest first, as compressed blocks.
    pub fn all_levels(&self, packed: &[u8]) -> Result<Vec<(usize, usize, Vec<u8>)>> {
        let raw = self.unpack(packed)?;
        let mut sizes: Vec<(usize, usize, usize)> = (0..self.levels.max(1)).map(|l| ((self.width >> l).max(1), (self.height >> l).max(1))).map(|(w, h)| (w, h, w.div_ceil(4) * h.div_ceil(4) * self.block_bytes())).collect();
        // Some keep only the largest, and a note on how to make the others.
        if self.flags & 0xc000 != 0 && raw.len() >= sizes[0].2 && raw.len() < sizes[0].2 + 64 { return Ok(vec![(sizes[0].0, sizes[0].1, raw[..sizes[0].2].to_vec())]) }
        // Cube maps and arrays hold more than one picture; those are not for this.
        if sizes.iter().map(|s| s.2).sum::<usize>() != raw.len() { return bad(format!("{}: {} bytes do not match its sizes", self.name, raw.len())); }
        let smallest_first = self.flags & 0x4_0000 != 0;
        if smallest_first { sizes.reverse(); }
        let mut at = 0;
        let mut out: Vec<_> = sizes.into_iter().map(|(w, h, n)| { at += n; (w, h, raw[at - n..at].to_vec()) }).collect();
        if smallest_first { out.reverse(); }
        Ok(out)
    }

    /// The largest mip level's compressed blocks, or RGBA pixels for the uncompressed formats (see `is_blocks`).
    pub fn top_level(&self, packed: &[u8]) -> Result<Vec<u8>> {
        if self.is_paired() {
            return bad(format!("{} needs its base texture", self.name));
        }
        let raw = self.unpack(packed)?;
        let last = self.flags & 0x4_0000 != 0;
        let pick = |len: usize| -> Result<&[u8]> {
            if raw.len() < len { return bad(format!("{}: {} bytes, top level needs {len}", self.name, raw.len())); }
            Ok(if last { &raw[raw.len() - len..] } else { &raw[..len] })
        };
        match u32::from_le_bytes(self.format) {
            // D3DFMT_L8, D3DFMT_A8R8G8B8, D3DFMT_X8R8G8B8
            50 => return Ok(pick(self.width * self.height)?.iter().flat_map(|&v| [v, v, v, 255]).collect()),
            21 | 22 => return Ok(pick(self.width * self.height * 4)?.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0], p[3]]).collect()),
            _ => {}
        }
        let len = self.blocks_len();
        if raw.len() < len {
            return bad(format!("{}: {} bytes, top level needs {len}", self.name, raw.len()));
        }
        // FLG_REV_MIP_ORDER: smallest level first.
        Ok(if self.flags & 0x4_0000 != 0 { raw[raw.len() - len..].to_vec() } else { raw[..len].to_vec() })
    }
}
