//! VROMFS: a compressed read-only archive of small files, including BLK files that share one name map.
use crate::{bad, blk, reader::{unzstd, Reader}, Error, Result};
use std::collections::HashMap;

const HEAD: [u8; 16] = [0x55, 0xaa, 0x55, 0xaa, 0x0f, 0xf0, 0x0f, 0xf0, 0x55, 0xaa, 0x55, 0xaa, 0x48, 0x12, 0x48, 0x12];
const TAIL: [u8; 16] = [0x48, 0x12, 0x48, 0x12, 0x55, 0xaa, 0x55, 0xaa, 0x0f, 0xf0, 0x0f, 0xf0, 0x55, 0xaa, 0x55, 0xaa];

pub struct Archive {
    data: Vec<u8>,
    files: HashMap<String, (usize, usize)>,
    names: Vec<String>,
    dict: Vec<u8>,
}

impl Archive {
    pub fn open(file: &[u8]) -> Result<Self> {
        let r = Reader::new(file);
        let extended = match r.slice(0, 4)? {
            b"VRFs" => false,
            b"VRFx" => true,
            _ => return bad("not a vromfs archive"),
        };
        let (raw, packed) = (r.u32_at(8)? as usize, r.u32_at(12)?);
        let start = 16 + if extended { r.u16_at(16)? as usize } else { 0 };
        let size = (packed & 0x03ff_ffff) as usize;
        let data = if size == 0 {
            r.slice(start, raw)?.to_vec()
        } else {
            let mut body = r.slice(start, size)?.to_vec();
            if body.len() >= 16 {
                body.iter_mut().zip(HEAD).for_each(|(b, k)| *b ^= k);
            }
            let end = body.len() & !3;
            if end >= 32 {
                body[end - 16..end].iter_mut().zip(TAIL).for_each(|(b, k)| *b ^= k);
            }
            unzstd(&body, raw)?
        };

        let r = Reader::new(&data);
        let ((names, n), (recs, recs_n)) = (r.tab_at(0)?, r.tab_at(16)?);
        let mut files = HashMap::new();
        for i in 0..n.min(recs_n) {
            let name = r.cstr_at(r.u32_at(names + i * 8)? as usize)?;
            let (ofs, len) = (r.u32_at(recs + i * 16)? as usize, r.u32_at(recs + i * 16 + 4)? as usize);
            r.slice(ofs, len)?;
            files.insert(name.trim_start_matches('/').to_lowercase(), (ofs, len));
        }
        let mut a = Archive { data, files, names: Vec::new(), dict: Vec::new() };
        // The shared name map is stored under a name starting with 0xff: 8 bytes of hash, 32 of dictionary id, then zstd.
        let nm = a.files.iter().find(|(k, _)| k.ends_with("nm") && k.len() <= 6 && !k.contains('.')).map(|(_, &(o, l))| (o, l));
        if let Some((o, l)) = nm.filter(|x| x.1 > 40) {
            let map = unzstd(&a.data[o + 40..o + l], 1 << 28)?;
            let mut r = Reader::new(&map);
            let (count, size) = (r.varint()? as usize, r.varint()? as usize);
            a.names = r.take(size)?.split(|&b| b == 0).take(count).map(|s| String::from_utf8_lossy(s).into_owned()).collect();
            if let Some(&(o, l)) = a.files.iter().find(|(k, _)| k.ends_with(".dict")).map(|(_, v)| v) {
                a.dict = a.data[o..o + l].to_vec();
            }
        }
        Ok(a)
    }

    pub fn list(&self) -> impl Iterator<Item = &str> {
        self.files.keys().map(String::as_str)
    }

    pub fn has(&self, name: &str) -> bool {
        self.files.contains_key(&name.to_lowercase())
    }

    pub fn read(&self, name: &str) -> Option<&[u8]> {
        self.files.get(&name.to_lowercase()).map(|&(o, l)| &self.data[o..o + l])
    }

    pub fn blk(&self, name: &str) -> Result<blk::Block> {
        let d = self.read(name).ok_or_else(|| Error::Format(format!("{name} is not in the archive")))?;
        match d.first() {
            Some(3) => blk::parse_shared(&d[1..], &self.names),
            Some(4) => blk::parse_shared(&unzstd(&d[1..], 1 << 28)?, &self.names),
            Some(5) => {
                use std::io::Read;
                let mut out = Vec::new();
                zstd::stream::read::Decoder::with_dictionary(&d[1..], &self.dict)
                    .and_then(|r| r.take(1 << 28).read_to_end(&mut out))
                    .map_err(|e| Error::Decompress(format!("zstd with dictionary: {e}")))?;
                blk::parse_shared(&out, &self.names)
            }
            _ => blk::parse(d),
        }
    }
}
