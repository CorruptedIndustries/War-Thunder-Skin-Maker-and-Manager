//! GRP: a pack of game resources (models, skeletons, animation...).
use crate::{bad, reader::Reader, Result};

pub const CLASS_DYN_MODEL: u32 = 0xB4B7_D9C4;
pub const CLASS_SKELETON: u32 = 0x56F8_1B6D;
pub const CLASS_ANIMATION: u32 = 0x40C5_86F9;
pub const CLASS_STATIC: u32 = 0x77F8_232F;

#[derive(Debug, Clone)]
pub struct Entry {
    pub name: String,
    pub class: u32,
    pub offset: usize,
    pub size: usize,
}

/// Parse the directory. `data` may be only the head of the file, as long as it covers the directory;
/// pass the real `file_len` so the last entry gets its size.
pub fn directory(data: &[u8], file_len: usize) -> Result<Vec<Entry>> {
    let r = Reader::new(data);
    if !matches!(r.slice(0, 4)?, b"GRP2" | b"GRP3") {
        return bad("not a GRP pack");
    }
    let (names, names_n) = r.tab_at(16)?;
    let (table, table_n) = r.tab_at(32)?;
    let mut out = Vec::new();
    for i in 0..table_n {
        let at = table + i * 12;
        let (class, offset, id) = (r.u32_at(at)?, r.u32_at(at + 4)? as usize, r.u16_at(at + 8)? as usize);
        if id >= names_n {
            return bad("GRP name index out of range");
        }
        let end = if i + 1 < table_n { r.u32_at(at + 12 + 4)? as usize } else { file_len };
        let name_ofs = r.i32_at(names + id * 4)?;
        if offset == 0 || name_ofs < 0 {
            continue;
        }
        out.push(Entry { name: r.cstr_at(name_ofs as usize)?, class, offset, size: end.saturating_sub(offset) });
    }
    Ok(out)
}

/// Bytes needed from the start of the file to read the directory.
pub fn directory_len(head: &[u8]) -> Result<usize> {
    Ok(Reader::new(head).u32_at(8)? as usize + 16)
}
