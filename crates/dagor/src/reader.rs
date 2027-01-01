use crate::{Error, Result};

/// Refuse to allocate more than this for one decompressed block: a corrupt size must not take the machine down.
const MAX_RAW: usize = 1 << 30;

/// Bounds-checked little-endian view over a byte slice.
#[derive(Clone, Copy)]
pub struct Reader<'a> {
    pub data: &'a [u8],
    pub pos: usize,
}

macro_rules! prim {
    ($name:ident, $at:ident, $t:ty) => {
        pub fn $at(&self, at: usize) -> Result<$t> {
            const N: usize = std::mem::size_of::<$t>();
            let end = at.checked_add(N).ok_or(Error::Eof(at))?;
            let b = self.data.get(at..end).ok_or(Error::Eof(at))?;
            Ok(<$t>::from_le_bytes(b.try_into().unwrap()))
        }
        pub fn $name(&mut self) -> Result<$t> {
            let v = self.$at(self.pos)?;
            self.pos += std::mem::size_of::<$t>();
            Ok(v)
        }
    };
}

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    prim!(u8, u8_at, u8);
    prim!(u16, u16_at, u16);
    prim!(i16, i16_at, i16);
    prim!(u32, u32_at, u32);
    prim!(i32, i32_at, i32);
    prim!(u64, u64_at, u64);
    prim!(f32, f32_at, f32);

    pub fn slice(&self, at: usize, len: usize) -> Result<&'a [u8]> {
        let end = at.checked_add(len).ok_or(Error::Eof(at))?;
        self.data.get(at..end).ok_or(Error::Eof(at))
    }

    pub fn take(&mut self, len: usize) -> Result<&'a [u8]> {
        let s = self.slice(self.pos, len)?;
        self.pos += len;
        Ok(s)
    }

    pub fn cstr_at(&self, at: usize) -> Result<String> {
        let rest = self.data.get(at..).ok_or(Error::Eof(at))?;
        let end = rest.iter().position(|&b| b == 0).ok_or(Error::Eof(at))?;
        Ok(String::from_utf8_lossy(&rest[..end]).into_owned())
    }

    /// `PatchableTab<T>` as stored in a dump: u32 offset, u32 count (then 8 bytes of padding).
    pub fn tab_at(&self, at: usize) -> Result<(usize, usize)> {
        Ok((self.u32_at(at)? as usize, self.u32_at(at + 4)? as usize))
    }

    /// LEB128-style unsigned integer used by binary BLK.
    pub fn varint(&mut self) -> Result<u32> {
        let mut v = 0u32;
        for i in 0..5 {
            let b = self.u8()?;
            v |= ((b & 0x7f) as u32).checked_shl(i * 7).unwrap_or(0);
            if b & 0x80 == 0 {
                break;
            }
        }
        Ok(v)
    }

    /// A tagged Dagor block: u32 (length | compression << 30), then the payload.
    pub fn packed_block(&mut self) -> Result<Vec<u8>> {
        let head = self.u32()?;
        let mut body = Reader::new(self.take((head & 0x3fff_ffff) as usize)?);
        match head >> 30 {
            0 => Ok(body.data.to_vec()),
            1 => unzstd(body.data, MAX_RAW),
            2 => {
                let raw = body.u32()? as usize;
                unoodle(&body.data[body.pos..], raw)
            }
            t => crate::bad(format!("unknown block compression {t}")),
        }
    }
}

pub fn unzstd(src: &[u8], limit: usize) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut out = Vec::new();
    zstd::stream::read::Decoder::with_buffer(src)
        .and_then(|d| d.take(limit as u64).read_to_end(&mut out))
        .map_err(|e| Error::Decompress(format!("zstd: {e}")))?;
    Ok(out)
}

pub fn unoodle(src: &[u8], raw: usize) -> Result<Vec<u8>> {
    if raw > MAX_RAW {
        return crate::bad(format!("implausible block size {raw}"));
    }
    let mut out = vec![0u8; raw];
    let got = oozextract::Extractor::new()
        .read_from_slice(src, &mut out)
        .map_err(|e| Error::Decompress(format!("oodle: {e:?}")))?;
    if got != raw {
        return Err(Error::Decompress(format!("oodle: {got} of {raw} bytes")));
    }
    Ok(out)
}
