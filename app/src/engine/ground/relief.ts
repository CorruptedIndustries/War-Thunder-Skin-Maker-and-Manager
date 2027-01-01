import { BufferAttribute, BufferGeometry } from "three";
import { heightAt, type Grid } from "./data.ts";

/** The shape of the land: a fine square around the aircraft inside coarser ones, out to the horizon. */
export type Ring = { step: number; /** Half the width of the square, in steps. */ half: number };
export const RINGS: Ring[] = [{ step: 1, half: 64 }, { step: 4, half: 64 }, { step: 16, half: 64 }];
const FAR = 32;

type Hole = [x0: number, z0: number, x1: number, z1: number];

/** In pieces of up to `piece` steps, so that what is behind the camera is not drawn. */
export function relief(grids: Grid[], around: [number, number], rings = RINGS, piece = 64): BufferGeometry[] {
  const last = grids.at(-1)!, mid = around.map((v) => Math.round(v / FAR) * FAR) as [number, number], out: BufferGeometry[] = [];

  /** One square of `nx` by `nz` steps, cut up. `coarse` is the step of the square outside it, or 0. */
  const square = (x0: number, z0: number, step: number, nx: number, nz: number, hole: Hole | null, coarse: number) => {
    const height = (i: number, j: number) => {
      const x = x0 + i * step, z = z0 + j * step, along = !coarse ? -1 : i === 0 || i === nx ? 1 : j === 0 || j === nz ? 0 : -1;
      if (along < 0) return heightAt(grids, x, z);
      // The rim follows the straight edges of the coarser square outside, or light would shine through between them.
      const v = along ? z : x, from = Math.floor(v / coarse) * coarse, t = (v - from) / coarse, at = (q: number) => (along ? heightAt(grids, x, q) : heightAt(grids, q, z));
      return t ? at(from) * (1 - t) + at(from + coarse) * t : at(v);
    };
    for (let pj = 0; pj < nz; pj += piece) for (let pi = 0; pi < nx; pi += piece) {
      const w = Math.min(piece, nx - pi), h = Math.min(piece, nz - pj), P = new Float32Array((w + 1) * (h + 1) * 3), N = new Float32Array(P.length), index: number[] = [];
      for (let j = 0, k = 0; j <= h; j++) for (let i = 0; i <= w; i++, k += 3) {
        const x = x0 + (pi + i) * step, z = z0 + (pj + j) * step;
        P[k] = x; P[k + 1] = height(pi + i, pj + j); P[k + 2] = z;
        const dx = (heightAt(grids, x - step, z) - heightAt(grids, x + step, z)) / (2 * step), dz = (heightAt(grids, x, z - step) - heightAt(grids, x, z + step)) / (2 * step), l = 1 / Math.hypot(dx, 1, dz);
        N[k] = dx * l; N[k + 1] = l; N[k + 2] = dz * l;
        if (i === w || j === h || (hole && x >= hole[0] && z >= hole[1] && x < hole[2] && z < hole[3])) continue;
        const a = j * (w + 1) + i, c = a + w + 1;
        index.push(a, c, a + 1, a + 1, c, c + 1);
      }
      if (!index.length) continue;
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(P, 3)); g.setAttribute("normal", new BufferAttribute(N, 3)); g.setIndex(new BufferAttribute(new Uint16Array(index), 1));
      g.computeBoundingSphere();
      out.push(g);
    }
  };
  let hole: Hole | null = null;
  rings.forEach((r, k) => {
    const w = r.step * r.half;
    square(mid[0] - w, mid[1] - w, r.step, r.half * 2, r.half * 2, hole, rings[k + 1]?.step ?? FAR);
    hole = [mid[0] - w, mid[1] - w, mid[0] + w, mid[1] + w];
  });
  const [w, h] = last.across.map((n) => Math.floor(((n - 1) * last.step) / FAR));
  square(last.at[0], last.at[1], FAR, w, h, hole, 0);
  return out;
}
