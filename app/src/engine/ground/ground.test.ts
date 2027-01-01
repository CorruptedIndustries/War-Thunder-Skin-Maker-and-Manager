import { describe, expect, it } from "vitest";
import { heightAt, heightOn, pair, parseLand, settle, text, type Grid } from "./data.ts";
import { relief } from "./relief.ts";

const grid = (at: [number, number], step: number, w: number, h: number, f: (x: number, z: number) => number): Grid => ({
  at, step, across: [w, h], min: 0, scale: 0.01, of: Uint16Array.from({ length: w * h }, (_, i) => Math.round(f(at[0] + (i % w) * step, at[1] + Math.floor(i / w) * step) * 100)),
});
/** Hills no grid can follow exactly, so that seams would show. */
const hills = (x: number, z: number) => 60 + 20 * Math.sin(x / 13) * Math.cos(z / 17) + 10 * Math.sin((x + z) / 5);
const grids = [grid([-300, -300], 1, 601, 601, hills), grid([-1024, -1024], 4, 513, 513, hills), grid([-2048, -2048], 16, 257, 257, hills)];

describe("heights", () => {
  it("are read between the points, and from the finest grid that covers the place", () => {
    const fine = grid([0, 0], 1, 3, 3, (x, z) => x + 2 * z), wide = grid([-10, -10], 10, 3, 3, () => 50);
    expect(heightOn(fine, 0.5, 1.25)).toBeCloseTo(3, 5);
    expect(heightOn(fine, 2.5, 0)).toBeNull();
    expect(heightAt([fine, wide], 2, 2)).toBeCloseTo(6, 5);
    expect(heightAt([fine, wide], 5, 5)).toBeCloseTo(50, 5);
  });
});

describe("the place of the aircraft", () => {
  it("is level under the wheels and joins the land around it", () => {
    const g = grid([-40, -40], 1, 81, 81, (x, z) => 30 + 0.01 * x + 0.02 * z), was = heightOn(g, 25, 5)!;
    settle(g, 0.3, -0.4);
    const h = heightOn(g, 0.3, -0.4)!;
    for (const [x, z] of [[6, 0], [-2, 3], [-2, -3]]) expect(heightOn(g, x, z)).toBeCloseTo(h, 5);
    expect(heightOn(g, 25, 5)).toBeCloseTo(was, 5);
  });
});

describe("the shape of the land", () => {
  const pieces = relief(grids, [3, -9]);
  /** Every edge used once lies on the outer border: anywhere else it is a gap. */
  it("has no gaps between fine and coarse squares", () => {
    const at = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`, seen = new Map<string, number>();
    for (const g of pieces) { const p = g.getAttribute("position"); for (let i = 0; i < p.count; i++) { const k = at(p.getX(i), p.getZ(i)), y = p.getY(i); if (seen.has(k)) expect(Math.abs(seen.get(k)! - y)).toBeLessThan(1e-3); else seen.set(k, y); } }
    let area = 0;
    for (const g of pieces) { const p = g.getAttribute("position"), n = g.index!; for (let i = 0; i < n.count; i += 3) { const [a, b, c] = [n.getX(i), n.getX(i + 1), n.getX(i + 2)]; const s = (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a)) - (p.getX(c) - p.getX(a)) * (p.getZ(b) - p.getZ(a)); expect(s).toBeLessThan(0); area -= s / 2; } }
    expect(area).toBeCloseTo(4096 * 4096, 0);
  });
  it("keeps every piece small enough for short indices", () => { for (const g of pieces) expect(g.getAttribute("position").count).toBeLessThan(65536); });
});

describe("the answer of the engine", () => {
  it("is taken apart", () => {
    const head = { level: "x", around: [1, 2], heights: [{ at: [0, 0], step: 1, across: [2, 2], min: 5, scale: 0.5, data: 0 }], weights: { width: 4, height: 4, mixes: [], data: 8 }, maps: [{ name: "m", width: 2, height: 2, data: 16 }], classes: [], materials: [], decals: [[3, 0, 3, [0, 0, 1, 1]]], points: 20, vertices: 1, index: 40, indices: 3 };
    let text_ = JSON.stringify(head); while (text_.length % 4) text_ += " ";
    const h = new TextEncoder().encode(text_), b = new ArrayBuffer(4 + h.length + 52);
    new DataView(b).setUint32(0, h.length, true); new Uint8Array(b).set(h, 4);
    new Uint16Array(b, 4 + h.length, 4).set([2, 4, 2, 4]); new Uint8Array(b, 4 + h.length + 16, 4).set([1, 2, 3, 4]); new Float32Array(b, 4 + h.length + 20, 5).set([7, 8, 0.5, 0.25, 1]); new Uint32Array(b, 4 + h.length + 40, 3).set([0, 0, 0]);
    const l = parseLand(b);
    expect(heightAt(l.heights, 1, 0)).toBe(7);
    expect([...l.maps[0].of]).toEqual([1, 2, 3, 4]);
    expect([...l.points]).toEqual([7, 8, 0.5, 0.25, 1]);
    expect(l.decals[0]).toEqual({ material: 3, first: 0, count: 3, area: [0, 0, 1, 1] });
  });
  it("gives settings with a fallback", () => {
    const s = { name: "", values: { texture: "a_tex_d*", size: [3, 4], one: 2 }, blocks: [] };
    expect([text(s, "texture"), pair(s, "size", [1, 1]), pair(s, "one", [1, 1]), pair(null, "size", [9, 9])]).toEqual(["a_tex_d", [3, 4], [2, 2], [9, 9]]);
  });
});
