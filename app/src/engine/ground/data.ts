import { bytes } from "../../api.ts";

/** What the `ground` call sends: the land of one level. Places are map coordinates with z negated, in metres. */

export type Settings = { name: string; values: Record<string, number | string | boolean | number[] | string[]>; blocks: Settings[] };
/** Rows run along x, from the smallest z to the largest. */
export type Grid = { at: [number, number]; step: number; across: [number, number]; min: number; scale: number; of: Uint16Array };
export type Mix = [page: number, second: number, classes: number[]];
export type Weights = { cell: number; across: [number, number]; origin: [number, number]; inner: number; border: number; page: number; perRow: number; width: number; height: number; mixes: Mix[]; blocks: Uint8Array };
export type DecalMaterial = { color: string; surface: string; above: boolean; bump: number; low: number; high: number; puddle: number; tint: number[] };
/** In the order they lie over each other, the topmost last. */
export type Decal = { material: number; first: number; count: number; area: [x0: number, z0: number, x1: number, z1: number] };
export type NumberMap = { name: string; width: number; height: number; of: Uint8Array };
export type Land = {
  level: string; around: [number, number]; heights: Grid[]; weights: Weights; maps: NumberMap[]; classes: Settings[]; tint: string; settings: Settings | null;
  decals: Decal[]; materials: DecalMaterial[];
  /** x, z, u, v, opacity for each corner. */
  points: Float32Array; index: Uint32Array;
};

export async function readLand(level: string, x: number, z: number): Promise<Land> { return parseLand(await bytes("ground", { level, x, z })); }

export function parseLand(b: ArrayBuffer): Land {
  const n = new DataView(b).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))), base = 4 + n;
  return {
    level: h.level, around: h.around, classes: h.classes, tint: h.tint ?? "", settings: h.settings ?? null, materials: h.materials,
    heights: h.heights.map((g: Grid & { data: number }) => ({ ...g, of: new Uint16Array(b, base + g.data, g.across[0] * g.across[1]) })),
    weights: { ...h.weights, blocks: new Uint8Array(b, base + h.weights.data, (h.weights.width * h.weights.height) / 2) },
    maps: h.maps.map((m: NumberMap & { data: number }) => ({ ...m, of: new Uint8Array(b, base + m.data, m.width * m.height) })),
    decals: h.decals.map(([material, first, count, area]: [number, number, number, Decal["area"]]) => ({ material, first, count, area })),
    points: new Float32Array(b, base + h.points, h.vertices * 5), index: new Uint32Array(b, base + h.index, h.indices),
  };
}

export const block = (s: Settings | null | undefined, name: string) => s?.blocks.find((b) => b.name === name) ?? null;
export function num(s: Settings | null | undefined, name: string, other: number) { const v = s?.values[name]; return typeof v === "number" ? v : other; }
export function text(s: Settings | null | undefined, name: string) { const v = s?.values[name]; return typeof v === "string" ? v.replace(/\*$/, "") : ""; }
export function pair(s: Settings | null | undefined, name: string, other: [number, number]): [number, number] { const v = s?.values[name]; return Array.isArray(v) && typeof v[0] === "number" ? [v[0], v[1] as number] : typeof v === "number" ? [v, v] : other; }

/** Height between the points of a grid, or none outside. */
export function heightOn(g: Grid, x: number, z: number): number | null {
  const u = (x - g.at[0]) / g.step, v = (z - g.at[1]) / g.step, [w, h] = g.across;
  if (!(u >= 0 && v >= 0 && u <= w - 1 && v <= h - 1)) return null;
  const i = Math.min(w - 2, Math.floor(u)), j = Math.min(h - 2, Math.floor(v)), a = u - i, b = v - j, at = (p: number, q: number) => g.of[q * w + p];
  return g.min + g.scale * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
}
/** Takes the last centimetres of slope out of the finest grid around a place, so that all wheels touch. */
export function settle(g: Grid, x: number, z: number, flat = 10, rim = 18) {
  const h = heightOn(g, x, z), [w] = g.across;
  if (h === null) return;
  const of = new Uint16Array(g.of), v = (h - g.min) / g.scale;
  for (let j = Math.max(0, Math.floor((z - rim - g.at[1]) / g.step)); j <= Math.min(g.across[1] - 1, (z + rim - g.at[1]) / g.step); j++) for (let i = Math.max(0, Math.floor((x - rim - g.at[0]) / g.step)); i <= Math.min(w - 1, (x + rim - g.at[0]) / g.step); i++) {
    const t = Math.min(1, Math.max(0, (Math.hypot(g.at[0] + i * g.step - x, g.at[1] + j * g.step - z) - flat) / (rim - flat))), s = t * t * (3 - 2 * t), k = j * w + i;
    of[k] = Math.round(v + (of[k] - v) * s);
  }
  g.of = of;
}
/** From the finest grid that covers the place. */
export function heightAt(grids: Grid[], x: number, z: number): number {
  for (const g of grids) { const h = heightOn(g, x, z); if (h !== null) return h; }
  return grids.at(-1)?.min ?? 0;
}
