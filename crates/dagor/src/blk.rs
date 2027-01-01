//! Binary BLK (Dagor's typed key/value tree), the variants with a private name map.
use crate::{bad, reader::{unzstd, Reader}, Result};

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Str(String),
    Int(i32),
    Real(f32),
    Bool(bool),
    Reals(Vec<f32>),
    Ints(Vec<i32>),
    Color(u32),
    Int64(i64),
}

#[derive(Debug, Clone, Default)]
pub struct Block {
    pub name: String,
    pub params: Vec<(String, Value)>,
    pub blocks: Vec<Block>,
}

impl Block {
    pub fn block(&self, name: &str) -> Option<&Block> {
        self.blocks.iter().find(|b| b.name == name)
    }
    pub fn get(&self, name: &str) -> Option<&Value> {
        self.params.iter().find(|(n, _)| n == name).map(|(_, v)| v)
    }
    pub fn str(&self, name: &str) -> Option<&str> {
        match self.get(name) {
            Some(Value::Str(s)) => Some(s),
            _ => None,
        }
    }
    pub fn int(&self, name: &str) -> Option<i32> {
        match self.get(name) {
            Some(Value::Int(v)) => Some(*v),
            _ => None,
        }
    }
}

pub fn parse(data: &[u8]) -> Result<Block> {
    parse_some(data, &|_| true)
}

/// Only the blocks at the top whose name is wanted; the whole of a file with 20 000 of them takes long and much memory.
pub fn parse_some(data: &[u8], want: &dyn Fn(&str) -> bool) -> Result<Block> {
    match data.first() {
        Some(1) => dump(&data[1..], false, &[], want),
        Some(6) => dump(&data[1..], true, &[], want),
        Some(2) if data.len() > 4 => {
            let n = u32::from_le_bytes([data[1], data[2], data[3], 0]) as usize;
            let body = data.get(4..4 + n).unwrap_or(&data[4..]);
            parse_some(&unzstd(body, 1 << 29)?, want)
        }
        Some(t) => bad(format!("unsupported BLK type {t}")),
        None => bad("empty BLK"),
    }
}

/// The other form of it, laid out for use in memory: what resources inside packs carry.
pub fn parse_frozen(data: &[u8], want: &dyn Fn(&str) -> bool) -> Result<Block> {
    let r = Reader::new(data);
    let map = r.u32_at(32)? as usize;
    let (list, n) = r.tab_at(map)?;
    if n > 1 << 20 { return bad("implausible name map") }
    let names = (0..n).map(|i| r.cstr_at(r.u32_at(list + i * 8)? as usize)).collect::<Result<Vec<_>>>()?;
    fn block(r: &Reader, at: usize, map: usize, names: &[String], want: Option<&dyn Fn(&str) -> bool>) -> Result<Block> {
        let ((params, params_n), (blocks, blocks_n)) = (r.tab_at(at)?, r.tab_at(at + 16)?);
        let name = |i: i32| names.get(i as usize).map(String::as_str).unwrap_or_default();
        let mut out = Block { name: name(r.i32_at(at + 40)?).into(), ..Default::default() };
        for i in 0..params_n {
            let p = params + i * 8;
            let (v, id, ty) = (r.u32_at(p)?, r.u16_at(p + 4)?, r.u16_at(p + 6)?);
            let at = map + v as usize;
            let reals = |n: usize| (0..n).map(|k| r.f32_at(at + k * 4)).collect::<Result<Vec<_>>>().map(Value::Reals);
            let ints = |n: usize| (0..n).map(|k| r.i32_at(at + k * 4)).collect::<Result<Vec<_>>>().map(Value::Ints);
            out.params.push((name(id as i32).into(), match ty {
                1 => Value::Str(r.cstr_at(at)?), 2 => Value::Int(v as i32), 3 => Value::Real(f32::from_bits(v)), 4 => reals(2)?, 5 => reals(3)?, 6 => reals(4)?, 7 => ints(2)?, 8 => ints(3)?,
                9 => Value::Bool(v & 0xff != 0), 10 => Value::Color(v), 11 => reals(12)?, 12 => Value::Int64(r.u64_at(at)? as i64), 13 => ints(4)?, t => return bad(format!("unknown BLK param type {t}")),
            }));
        }
        for i in 0..blocks_n {
            // Children lie after their parent; one that points back would never end.
            let c = blocks + i * 48;
            if c <= at { return bad("BLK block layout") }
            if want.is_none_or(|w| w(name(r.i32_at(c + 40).unwrap_or(-1)))) { out.blocks.push(block(r, c, map, names, None)?) }
        }
        Ok(out)
    }
    block(&r, 0, map, &names, Some(want))
}

/// A dump whose names continue a map shared by the whole archive.
pub(crate) fn parse_shared(data: &[u8], shared: &[String]) -> Result<Block> {
    dump(data, false, shared, &|_| true)
}

fn dump(data: &[u8], dedup: bool, shared: &[String], want: &dyn Fn(&str) -> bool) -> Result<Block> {
    let mut r = Reader::new(data);
    let count = r.varint()? as usize;
    let mut names = Vec::new();
    if count > 0 {
        let size = r.varint()? as usize;
        names = r.take(size)?.split(|&b| b == 0).take(count).map(|s| String::from_utf8_lossy(s).into_owned()).collect();
    }
    let (blocks_n, params_n, complex_n) = (r.varint()? as usize, r.varint()? as usize, r.varint()? as usize);
    let complex = Reader::new(r.take(complex_n)?);
    let raw = Reader::new(r.take(params_n.checked_mul(8).ok_or(crate::Error::Eof(0))?)?);
    let name = |i: usize| shared.get(i).or_else(|| names.get(i - shared.len())).cloned().ok_or_else(|| crate::Error::Format("BLK name out of range".into()));

    let param = |i: usize| -> Result<(String, Value)> {
        let (head, v) = (raw.u32_at(i * 8)?, raw.u32_at(i * 8 + 4)?);
        let at = v as usize;
        let reals = |n: usize| (0..n).map(|k| complex.f32_at(at + k * 4)).collect::<Result<Vec<_>>>().map(Value::Reals);
        let ints = |n: usize| (0..n).map(|k| complex.i32_at(at + k * 4)).collect::<Result<Vec<_>>>().map(Value::Ints);
        let value = match head >> 24 {
            1 if v & 0x8000_0000 != 0 => Value::Str(name((v & 0x7fff_ffff) as usize)?),
            1 => Value::Str(complex.cstr_at(at)?),
            2 => Value::Int(v as i32),
            3 => Value::Real(f32::from_bits(v)),
            4 => reals(2)?,
            5 => reals(3)?,
            6 => reals(4)?,
            7 => ints(2)?,
            8 => ints(3)?,
            9 => Value::Bool(v != 0),
            10 => Value::Color(v),
            11 => reals(12)?,
            12 => Value::Int64(complex.u64_at(at)? as i64),
            13 => ints(4)?,
            t => return bad(format!("unknown BLK param type {t}")),
        };
        Ok((name((head & 0xff_ffff) as usize)?, value))
    };

    struct Info { name: usize, params: (usize, usize), blocks: (usize, usize) }
    let mut infos = Vec::new();
    let mut cursor = 0;
    for _ in 0..blocks_n {
        let (nm, pn, bn) = (r.varint()? as usize, r.varint()? as usize, r.varint()? as usize);
        let first = if bn > 0 { r.varint()? as usize } else { 0 };
        let at = if dedup { if pn > 0 { r.varint()? as usize } else { 0 } } else { cursor };
        cursor += pn;
        // Children always come after their parent, so a file that points backwards is corrupt (and would loop).
        if bn > 0 && (first <= infos.len() || first + bn > blocks_n) {
            return bad("BLK block layout");
        }
        infos.push(Info { name: nm, params: (at, pn), blocks: (first, bn) });
    }
    // Children come after their parent, so one pass forwards marks everything below what is wanted.
    let mut needed = vec![false; infos.len()];
    for (i, info) in infos.iter().enumerate() {
        if i == 0 { needed[0] = true }
        for c in info.blocks.0..info.blocks.0 + info.blocks.1 {
            needed[c] = needed[i] && (i > 0 || infos[c].name == 0 || want(&name(infos[c].name - 1)?));
        }
    }
    let mut built: Vec<Option<Block>> = (0..infos.len()).map(|_| None).collect();
    for (i, info) in infos.iter().enumerate().rev() {
        if !needed[i] { continue }
        built[i] = Some(Block {
            name: if info.name == 0 { String::new() } else { name(info.name - 1)? },
            params: (info.params.0..info.params.0 + info.params.1).map(param).collect::<Result<_>>()?,
            blocks: (info.blocks.0..info.blocks.0 + info.blocks.1).filter_map(|c| built[c].take()).collect(),
        });
    }
    built.into_iter().next().flatten().ok_or_else(|| crate::Error::Format("BLK has no root".into()))
}
