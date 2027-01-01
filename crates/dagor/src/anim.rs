//! A2D: the movements of a model's nodes (landing gear, flaps, canopies), one clip per vehicle.
//!
//! The samples inside are packed with ACL, the Animation Compression Library (MIT, Nicholas Frechette). This reads the
//! one layout the packs use: variable bit rates, rotations without their w, no database and no dropped keyframes.
use crate::{bad, reader::Reader, skeleton::Mat4, Result};
use std::collections::HashMap;

const LABEL: u32 = 0x4d49_4e41; // "ANIM"
const ACL_TAG: u32 = 0xac11_ac11;
const HEADER: usize = 8;
const TRANSFORMS: usize = HEADER + 24;

pub struct Clip {
    data: Vec<u8>,
    /// Node name to track.
    nodes: HashMap<String, usize>,
    pub tracks: usize,
    pub samples: usize,
    pub rate: f32,
    head: Head,
    /// What each sub-track is, and its place among those of its kind. Rotations, translations, scales.
    kinds: [Vec<Kind>; 3],
}

#[derive(Clone, Copy, PartialEq)]
enum Kind { Rest, Fixed(usize), Moving(usize) }

struct Head { segments: usize, variable: usize, moving: [usize; 3], fixed: [usize; 2], segment_headers: usize, constants: usize, ranges: usize, raw_bits: u32 }

#[derive(Debug, Clone, Copy)]
pub struct Pose { pub at: [f32; 3], pub turn: [f32; 4], pub scale: [f32; 3] }

impl Pose {
    pub fn matrix(&self) -> Mat4 {
        let ([x, y, z, w], s, p) = (self.turn, self.scale, self.at);
        [
            (1. - 2. * (y * y + z * z)) * s[0], 2. * (x * y + z * w) * s[0], 2. * (x * z - y * w) * s[0], 0.,
            2. * (x * y - z * w) * s[1], (1. - 2. * (x * x + z * z)) * s[1], 2. * (y * z + x * w) * s[1], 0.,
            2. * (x * z + y * w) * s[2], 2. * (y * z - x * w) * s[2], (1. - 2. * (x * x + y * y)) * s[2], 0.,
            p[0], p[1], p[2], 1.,
        ]
    }
}

pub fn parse(raw: &[u8]) -> Result<Clip> {
    let file = Reader::new(raw).packed_block()?;
    let r = Reader::new(&file);
    if r.u32_at(0)? != LABEL {
        return bad("not an animation");
    }
    let (version, head, size) = (r.u32_at(4)?, r.u32_at(8)? as usize, r.u32_at(12)? as usize);
    if !matches!(version, 0x300 | 0x301) || head != 16 {
        return bad(format!("animation version {version:#x}"));
    }
    let dump = Reader::new(r.slice(16, size)?);
    let tail = Reader::new(r.slice(16 + size, 64)?);
    // The rotation channel names every node; positions and scales share its tracks.
    let (channels, n) = tail.tab_at(16)?;
    if n == 0 {
        return bad("animation without rotations");
    }
    let count = dump.u32_at(channels + 16)? as usize;
    let (tracks_at, track_of, names) = (dump.u32_at(channels)? as usize, dump.u32_at(channels + 8)? as usize, dump.u32_at(channels + 32)? as usize);
    let nodes = (0..count).map(|i| Ok((dump.cstr_at(dump.u32_at(names + i * 8)? as usize)?, dump.u16_at(track_of + i * 2)? as usize))).collect::<Result<HashMap<_, _>>>()?;
    let len = dump.u32_at(tracks_at)? as usize;
    clip(dump.slice(tracks_at, len)?.to_vec(), nodes)
}

fn clip(data: Vec<u8>, nodes: HashMap<String, usize>) -> Result<Clip> {
    let r = Reader::new(&data);
    let (tag, version, algorithm, kind) = (r.u32_at(HEADER)?, r.u16_at(HEADER + 4)?, r.u8_at(HEADER + 6)?, r.u8_at(HEADER + 7)?);
    let (tracks, samples, rate, misc) = (r.u32_at(HEADER + 8)? as usize, r.u32_at(HEADER + 12)? as usize, r.f32_at(HEADER + 16)?, r.u32_at(HEADER + 20)?);
    if tag != ACL_TAG || algorithm != 0 || kind != 12 {
        return bad("unknown animation compression");
    }
    let (scaled, unit, formats, database, dropped) = (misc & 1 != 0, misc >> 1 & 1 != 0, (misc >> 2 & 1, misc >> 3 & 1, misc >> 4 & 15), misc >> 8 & 1 != 0, misc >> 10 & 1 != 0);
    if formats != (1, 1, 3) || database || dropped || (scaled && !unit) || tracks > 65_536 {
        return bad(format!("animation layout {misc:#x}"));
    }
    let t = |i: usize| r.u32_at(TRANSFORMS + i * 4).map(|v| v as usize);
    let head = Head {
        segments: t(0)?, variable: t(1)?, moving: [t(2)?, t(3)?, t(4)?], fixed: [t(5)?, t(6)?],
        segment_headers: t(9)?, constants: t(11)?, ranges: t(12)?, raw_bits: if version >= 9 { 31 } else { 32 },
    };
    // Two bits for each sub-track, highest first; every kind starts on a new word.
    let words = tracks.div_ceil(16);
    let mut kinds = [Vec::new(), Vec::new(), Vec::new()];
    for (k, out) in kinds.iter_mut().enumerate() {
        let (mut fixed, mut moving) = (0, 0);
        for i in 0..tracks {
            let v = if k == 2 && !scaled { 0 } else { r.u32_at(TRANSFORMS + t(10)? + (k * words + i / 16) * 4)? >> (30 - i % 16 * 2) & 3 };
            out.push(match v { 1 => { fixed += 1; Kind::Fixed(fixed - 1) } 2 => { moving += 1; Kind::Moving(moving - 1) } _ => Kind::Rest });
        }
        if moving != head.moving[k] {
            return bad("animation tracks do not add up");
        }
    }
    Ok(Clip { nodes, tracks, samples, rate, head, kinds, data })
}

/// Rotations are stored without w, which is never negative.
fn with_w(v: [f32; 3]) -> [f32; 4] {
    [v[0], v[1], v[2], (1. - v[0] * v[0] - v[1] * v[1] - v[2] * v[2]).max(0.).sqrt()]
}

impl Clip {
    pub fn seconds(&self) -> f32 { self.samples.saturating_sub(1) as f32 / self.rate }
    pub fn track(&self, node: &str) -> Option<usize> { self.nodes.get(node).copied().filter(|t| *t < self.tracks) }

    /// Where a node stands relative to its parent. `at` runs from 0 to 1 over the whole clip.
    pub fn sample(&self, track: usize, at: f32) -> Result<Pose> {
        let t = at.clamp(0., 1.) * self.samples.saturating_sub(1) as f32;
        let (a, b, k) = (t.floor() as usize, t.ceil() as usize, t.fract());
        let part = |kind: usize| -> Result<Option<[[f32; 3]; 2]>> {
            Ok(match *self.kinds[kind].get(track).unwrap_or(&Kind::Rest) {
                Kind::Rest => None,
                Kind::Fixed(i) => { let v = self.fixed(kind, i)?; Some([v, v]) }
                Kind::Moving(i) => Some([self.moving(kind, i, a)?, self.moving(kind, i, b)?]),
            })
        };
        let mix = |v: [[f32; 3]; 2]| -> [f32; 3] { std::array::from_fn(|i| v[0][i] + (v[1][i] - v[0][i]) * k) };
        let turn = match part(0)? {
            None => [0., 0., 0., 1.],
            Some([p, q]) => {
                let (p, q) = (with_w(p), with_w(q));
                let same = if (0..4).map(|i| p[i] * q[i]).sum::<f32>() < 0. { -1. } else { 1. };
                let v: [f32; 4] = std::array::from_fn(|i| p[i] + (q[i] * same - p[i]) * k);
                let l = v.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
                v.map(|x| x / l)
            }
        };
        Ok(Pose { at: part(1)?.map_or([0.; 3], mix), turn, scale: part(2)?.map_or([1.; 3], mix) })
    }

    fn fixed(&self, kind: usize, i: usize) -> Result<[f32; 3]> {
        let (r, base, [turns, moves]) = (Reader::new(&self.data), TRANSFORMS + self.head.constants, self.head.fixed);
        if kind == 0 {
            // Groups of four, x of all of them first; the last group is as short as it needs to be.
            let (group, wide) = (i / 4 * 4, (turns - i / 4 * 4).min(4));
            return Ok([r.f32_at(base + (group * 3 + i % 4) * 4)?, r.f32_at(base + (group * 3 + wide + i % 4) * 4)?, r.f32_at(base + (group * 3 + wide * 2 + i % 4) * 4)?]);
        }
        let at = base + (turns + if kind == 2 { moves } else { 0 } + i) * 12;
        Ok([r.f32_at(at)?, r.f32_at(at + 4)?, r.f32_at(at + 8)?])
    }

    /// Bits are packed from the highest down.
    fn bits(&self, at: usize, count: u32) -> Result<u32> {
        let r = Reader::new(&self.data);
        let mut v = 0u64;
        for i in 0..5 { v = v << 8 | r.u8_at(at / 8 + i).unwrap_or(0) as u64; }
        if at / 8 >= self.data.len() { return bad("animation data ends early"); }
        Ok((v >> (40 - at as u32 % 8 - count)) as u32 & ((1u64 << count) - 1) as u32)
    }

    fn moving(&self, kind: usize, i: usize, sample: usize) -> Result<[f32; 3]> {
        let (r, h) = (Reader::new(&self.data), &self.head);
        let mut segment = 0;
        let mut first = 0;
        if h.segments > 1 {
            for s in 0..h.segments {
                let start = r.u32_at(TRANSFORMS + 52 + s * 4)? as usize;
                if start <= sample { (segment, first) = (s, start); }
            }
        }
        let sh = TRANSFORMS + h.segment_headers + segment * 16;
        let (pose, turns, moves, data) = (r.u32_at(sh)? as usize, r.u32_at(sh + 4)? as usize, r.u32_at(sh + 8)? as usize, TRANSFORMS + r.u32_at(sh + 12)? as usize);
        let padded = h.moving[0].next_multiple_of(4);
        // Where this kind begins among the formats and the ranges of one segment, and of the clip.
        let (before, clip_before) = match kind { 0 => (0, 0), 1 => (padded, h.moving[0]), _ => (padded + h.moving[1], h.moving[0] + h.moving[1]) };
        // Offsets are aligned as addresses, and the buffer itself sits on 16 bytes.
        let ranges = (data + h.variable).next_multiple_of(2);
        let animated = (ranges + if h.segments > 1 { h.variable * 6 } else { 0 }).next_multiple_of(4);
        let width = |bits: u32| if bits == h.raw_bits { 96 } else { bits as usize * 3 };
        let mut at = animated * 8 + (sample - first) * pose + match kind { 0 => 0, 1 => turns, _ => turns + moves };
        for k in 0..i { at += width(r.u8_at(data + before + k)? as u32); }
        let bits = r.u8_at(data + before + i)? as u32;
        if bits == h.raw_bits {
            let f = |o: usize| self.bits(at + o, 32).map(f32::from_bits);
            return Ok([f(0)?, f(32)?, f(64)?]);
        }
        // The range within the segment: a byte each for lowest and extent. Rotations keep theirs in groups of four.
        let byte = |c: usize| -> Result<f32> {
            let o = if kind == 0 { ranges + i / 4 * 24 + c * 4 + i % 4 } else { ranges + (before + i) * 6 + c };
            Ok(r.u8_at(o)? as f32)
        };
        let mut v = [0f32; 3];
        for (c, x) in v.iter_mut().enumerate() {
            if bits == 0 {
                // It does not move within this segment: the six bytes are three values of 16 bits.
                *x = if kind == 0 { (byte(c * 2)? * 256. + byte(c * 2 + 1)?) / 65535. } else { r.u16_at(ranges + (before + i) * 6 + c * 2)? as f32 / 65535. };
                continue;
            }
            *x = self.bits(at + c * bits as usize, bits)? as f32 / ((1u32 << bits) - 1) as f32;
            if h.segments > 1 { *x = *x * byte(3 + c)? / 255. + byte(c)? / 255.; }
        }
        // And the range within the whole clip.
        let clip = TRANSFORMS + h.ranges;
        for (c, x) in v.iter_mut().enumerate() {
            let (lo, wide) = if kind == 0 {
                let (group, n) = (i / 4 * 4, (h.moving[0] - i / 4 * 4).min(4));
                let f = |k: usize| r.f32_at(clip + group * 24 + (k * n + i % 4) * 4);
                (f(c)?, f(3 + c)?)
            } else {
                let o = clip + (clip_before + i) * 24;
                (r.f32_at(o + c * 4)?, r.f32_at(o + 12 + c * 4)?)
            };
            *x = *x * wide + lo;
        }
        Ok(v)
    }
}
