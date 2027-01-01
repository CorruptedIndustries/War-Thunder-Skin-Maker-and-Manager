import { describe, expect, it } from "vitest";
import { untile, wrap } from "./model.ts";

describe("wrap", () => {
  it("adds nothing for what stays inside the texture", () => expect(wrap(new Float32Array([0, 0, 1, 0, 0, 1]), new Uint32Array([0, 1, 2])).from).toEqual([]));
  it("brings what leaves on the right back in on the left", () => {
    const r = wrap(new Float32Array([0.9, 0.2, 1.1, 0.2, 0.9, 0.4]), new Uint32Array([0, 1, 2]));
    expect(r.from).toEqual([0, 1, 2]);
    r.at.forEach((v, i) => expect(v).toBeCloseTo([-0.1, 0.2, 0.1, 0.2, -0.1, 0.4][i], 5));
  });
  it("fills all three other corners when a corner of the texture is crossed", () => expect(wrap(new Float32Array([0.9, 0.9, 1.1, 0.9, 0.9, 1.1]), new Uint32Array([0, 1, 2])).from.length).toBe(9));
});

describe("untile", () => {
  it("leaves parts inside the texture alone", () => {
    const r = untile(new Float32Array([0, 0, 1, 0, 0, 1]), new Uint32Array([0, 1, 2]));
    expect([...r.index]).toEqual([0, 1, 2]);
    expect(r.extraFrom).toEqual([]);
  });
  it("shifts a part on a neighbouring tile by whole tiles, without moving a vertex it shares with another part", () => {
    // Vertex 1 belongs to a triangle inside the square and to one on the tile to its right.
    const uv = new Float32Array([0.5, 0, 1, 0.5, 0.5, 1, 1.5, 0, 1.5, 1]);
    const r = untile(uv, new Uint32Array([0, 1, 2, 1, 3, 4]));
    expect([...r.index.slice(0, 3)]).toEqual([0, 1, 2]);
    expect([...r.index.slice(3)]).toEqual([5, 6, 7]);
    expect(r.extraFrom).toEqual([1, 3, 4]);
    expect(r.extraUv).toEqual([0, 0.5, 0.5, 0, 0.5, 1]);
  });
  it("handles negative tiles", () => {
    const r = untile(new Float32Array([-0.9, -0.9, -0.1, -0.9, -0.9, -0.1]), new Uint32Array([0, 1, 2]));
    r.extraUv.forEach((v) => { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); });
  });
});
