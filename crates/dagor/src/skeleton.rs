//! GeomNodeTree: the named node hierarchy that places a model's rigid parts.
use crate::{bad, reader::Reader, Result};

/// Column-major 4x4 matrix.
pub type Mat4 = [f32; 16];
pub const IDENTITY: Mat4 = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];

#[derive(Debug, Clone)]
pub struct Node {
    pub name: String,
    pub parent: Option<usize>,
    pub local: Mat4,
    pub world: Mat4,
}

const NODE: usize = 160;

pub fn mul(a: &Mat4, b: &Mat4) -> Mat4 {
    std::array::from_fn(|i| (0..4).map(|k| a[k * 4 + i % 4] * b[i / 4 * 4 + k]).sum())
}

pub fn parse(data: &[u8]) -> Result<Vec<Node>> {
    let mut r = Reader::new(data);
    let size = (r.u32()? & 0xf_ffff) as usize;
    let count = r.u32()?;
    let n = (count & 0x7fff_ffff) as usize;
    let unpacked;
    let d = if count & 0x8000_0000 != 0 {
        unpacked = r.packed_block()?;
        Reader::new(&unpacked)
    } else {
        Reader::new(r.take(size)?)
    };
    if n * NODE > d.data.len() {
        return bad("skeleton is larger than its data");
    }
    let mut nodes: Vec<Node> = Vec::with_capacity(n);
    for i in 0..n {
        let at = i * NODE;
        let mut local = [0f32; 16];
        for (k, v) in local.iter_mut().enumerate() {
            *v = d.f32_at(at + k * 4)?;
        }
        for (k, v) in [(3, 0.), (7, 0.), (11, 0.), (15, 1.)] {
            local[k] = v;
        }
        let p = d.i32_at(at + 144)?;
        let parent = (p >= 0 && p as usize / NODE < i).then_some(p as usize / NODE);
        let world = parent.map_or(local, |p| mul(&nodes[p].world, &local));
        nodes.push(Node { name: d.cstr_at(d.u32_at(at + 152)? as usize)?, parent, local, world });
    }
    Ok(nodes)
}
