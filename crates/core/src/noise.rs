//! The volume of noise by which the game decides where paint is worn and moss grows. The engine makes it anew at every start, always
//! from the same seeds, so made the same way it puts every patch on the same spot as in the game.
use rayon::prelude::*;
use std::sync::OnceLock;

const SIDE: usize = 64;
const B: usize = 256;

struct Perlin { order: [usize; B * 2 + 2], slope: [[f32; 3]; B * 2 + 2] }

impl Perlin {
    fn new(seed: u32) -> Self {
        // The C library's own random numbers, as the game is built with.
        let mut state = seed;
        let mut random = || { state = state.wrapping_mul(214013).wrapping_add(2531011); (state >> 16 & 0x7fff) as usize };
        let (mut order, mut slope) = ([0; B * 2 + 2], [[0f32; 3]; B * 2 + 2]);
        for i in 0..B {
            order[i] = i;
            // For noise in one and two dimensions, which is not used here but takes its share of the numbers.
            (0..3).for_each(|_| { random(); });
            let g: [f32; 3] = std::array::from_fn(|_| ((random() % (B + B)) as f32 - B as f32) / B as f32);
            let l = g.iter().map(|v| v * v).sum::<f32>().sqrt();
            slope[i] = g.map(|v| v / l);
        }
        for i in (1..B).rev() { order.swap(i, random() % B); }
        for i in 0..B + 2 { order[B + i] = order[i]; slope[B + i] = slope[i]; }
        Perlin { order, slope }
    }

    /// Repeats after `mask + 1` cells.
    fn at(&self, p: [f32; 3], mask: usize) -> f32 {
        let cell = p.map(|v| (v as usize & mask, (v as usize + 1) & mask, v - v.floor()));
        let ease = |t: f32| t * t * (3. - 2. * t);
        let mix = |t: f32, a: f32, b: f32| a + t * (b - a);
        let pick = |c: usize, k: usize| if c == 0 { cell[k].0 } else { cell[k].1 };
        let corner = |x: usize, y: usize, z: usize| {
            let g = self.slope[self.order[self.order[pick(x, 0)] + pick(y, 1)] + pick(z, 2)];
            [x, y, z].iter().enumerate().map(|(k, c)| (cell[k].2 - *c as f32) * g[k]).sum::<f32>()
        };
        let [tx, ty, tz] = [0, 1, 2].map(|k| ease(cell[k].2));
        let plane = |z: usize| mix(ty, mix(tx, corner(0, 0, z), corner(1, 0, z)), mix(tx, corner(0, 1, z), corner(1, 1, z)));
        mix(tz, plane(0), plane(1))
    }
}

/// 64 x 64 x 64 places, two independent values each, x fastest.
pub fn volume() -> &'static [u8] {
    static MADE: OnceLock<Vec<u8>> = OnceLock::new();
    MADE.get_or_init(|| {
        let layers: Vec<Vec<f32>> = [10, 101].into_par_iter().map(|seed| {
            let n = Perlin::new(seed);
            (0..SIDE * SIDE * SIDE).into_par_iter().map(|i| {
                let mut p = [i % SIDE, i / SIDE % SIDE, i / (SIDE * SIDE)].map(|v| (v as f32 + 0.5) * 2. / SIDE as f32);
                let (mut sum, mut share, mut period) = (0., 1., 2);
                for _ in 0..6 {
                    sum += share * n.at(p, period - 1);
                    share *= 0.71;
                    p = p.map(|v| v * 2.);
                    period *= 2;
                }
                sum
            }).collect()
        }).collect();
        // Stretched to the full range, each by itself.
        let ends = layers.iter().map(|l| l.iter().fold((f32::MAX, f32::MIN), |(a, b), v| (a.min(*v), b.max(*v)))).collect::<Vec<_>>();
        (0..layers[0].len()).flat_map(|i| [0, 1].map(|c| ((layers[c][i] - ends[c].0) / (ends[c].1 - ends[c].0) * 255.) as u8)).collect()
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn repeats_and_fills_the_range() {
        let v = super::volume();
        assert_eq!(v.len(), 64 * 64 * 64 * 2);
        for c in 0..2 {
            let one: Vec<i32> = v.iter().skip(c).step_by(2).map(|b| *b as i32).collect();
            assert_eq!((one.iter().min(), one.iter().max()), (Some(&0), Some(&255)));
            // The last row meets the first as closely as any two neighbours.
            let step = |a: usize, b: usize| (0..4096).map(|i| (one[i * 64 + a] - one[i * 64 + b]).abs()).sum::<i32>();
            assert!(step(63, 0) < step(20, 21) * 2, "{} {}", step(63, 0), step(20, 21));
        }
    }
}
