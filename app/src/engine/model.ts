import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from "three";
import { MeshBVH } from "three-mesh-bvh";
import { INSIDE } from "./types.ts";

type RawPart = { node: string; start: number; count: number; /** Not on this vehicle, but painted with the rest: it may come with a modification. */ hidden?: boolean };
type RawSet = {
  texture: string; normal: string; shared: boolean; cutout: boolean; blend: boolean; opacity: number; vertices: number; indices: number;
  position: number; norm: number; uv: number; index: number; down: [number, number] | null; parts: RawPart[];
  pane?: boolean; kind?: "" | "screen" | "mirror";
  camo?: string; camo_uv?: number; ao?: string;
};

/** `details` are engines, guns and other fittings: seen, but nobody's own skin. `stores` hang under the wings. */
export type Role = "body" | "details" | "stores" | "cockpit" | "glass";
export type PartSet = {
  key: string;
  texture: string;
  normal: string;
  role: Role;
  cutout: boolean;
  blend: boolean;
  opacity: number;
  geometry: BufferGeometry;
  parts: RawPart[];
  area: number;
  /** Its texture is also used by other aircraft. */
  shared: boolean;
  /** The same corners with the wheels out. The geometry itself has them folded, which is how a skin is painted and seen in flight. */
  down: { position: BufferAttribute; normal: BufferAttribute } | null;
  /** Cockpit glass with a texture: clear where the texture is empty, solid where something is painted. */
  pane?: boolean;
  /** For painting, where it differs: triangles that cross the edge of the texture come back in on the other side. */
  paint?: BufferGeometry;
  /** Has no texture, but is not glass either. */
  kind?: "" | "screen" | "mirror";
  /** On a tank: the camouflage that shows between the paint, laid by the geometry's `camo` coordinates, and the texture that says how much sky each place sees. */
  camo?: string;
  ao?: string;
  /** That camouflage is the army's: this is what a skin is for. */
  army?: boolean;
};
export type Model = { name: string; min: number[]; max: number[]; sets: PartSet[]; gear: boolean; /** Stands on the ground by itself, and is painted over a camouflage. */ tank?: boolean; /** The pilot's eyes, in a cockpit. */ eye?: [number, number, number] };

/**
 * Which parts of a tank wear the army's camouflage. Guns, tracks and baggage have a colour of their own, and so has the inside of a tank that
 * can be looked into; but a few wear nothing else, and then that is their paint.
 */
export function camouflaged<T extends { camo?: string; cutout: boolean }>(sets: T[]): Set<T> {
  const all = sets.filter((s) => s.camo?.includes("camo") && !s.cutout), outside = all.filter((s) => !s.camo!.includes("inside"));
  return new Set(outside.length ? outside : all);
}

/** Damaged versions of parts share the model with the whole ones. */
const NEVER = /dmg|destr|_break/;

const COCKPIT = /cockpit|interior|inside|pilot|pribor/;
const STORES = /pylon|launcher|rack|(?:drop|fuel|gal)_?.*tank|_pod|gun_?pod|missile|rocket|bazooka|bomb|torpedo|sidewinder|adapter|container|hvar|lau_|bru_|etc_\d/;
const HUNG = /pylon|bomb|rocket|missile|torpedo|weapon|gun_?pod|tank_|_tank/;

function area(p: Float32Array, idx: Uint32Array) {
  let sum = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    sum += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return sum;
}

/**
 * Bring every triangle's texture coordinates into the 0..1 square, which is where the texture is painted.
 * Models may place whole parts on a neighbouring tile; the game wraps them, so a whole-tile shift is exact.
 */
export function untile(uv: Float32Array, index: Uint32Array) {
  const shift = new Map<number, number>();
  const extraFrom: number[] = [], extraUv: number[] = [];
  const out = index.slice();
  const count = uv.length / 2;
  for (let i = 0; i < index.length; i += 3) {
    let u = 0, v = 0;
    for (let k = 0; k < 3; k++) { u += uv[index[i + k] * 2] / 3; v += uv[index[i + k] * 2 + 1] / 3; }
    const fu = Math.floor(u), fv = Math.floor(v);
    if (!fu && !fv) continue;
    for (let k = 0; k < 3; k++) {
      const from = index[i + k];
      const key = from * 4096 + (fu + 32) * 64 + (fv + 32);
      let to = shift.get(key);
      if (to === undefined) {
        to = count + extraFrom.length;
        shift.set(key, to);
        extraFrom.push(from);
        extraUv.push(uv[from * 2] - fu, uv[from * 2 + 1] - fv);
      }
      out[i + k] = to;
    }
  }
  return { index: out, extraFrom, extraUv };
}

/**
 * The game repeats a texture without end, so a triangle that leaves it on one side is painted on the other. Gives the corners to add, as
 * the corner they copy and its new place in the texture: three for each triangle that is missing.
 */
export function wrap(uv: Float32Array, index: Uint32Array) {
  const from: number[] = [], at: number[] = [], E = 1e-4;
  for (let i = 0; i < index.length; i += 3) {
    const c = [index[i], index[i + 1], index[i + 2]], us = c.map((k) => uv[k * 2]), vs = c.map((k) => uv[k * 2 + 1]), lo = [Math.min(...us), Math.min(...vs)], hi = [Math.max(...us), Math.max(...vs)];
    if (lo[0] >= -E && lo[1] >= -E && hi[0] <= 1 + E && hi[1] <= 1 + E) continue;
    for (const du of [-1, 0, 1]) for (const dv of [-1, 0, 1]) if ((du || dv) && lo[0] + du < 1 - E && hi[0] + du > E && lo[1] + dv < 1 - E && hi[1] + dv > E) c.forEach((k, j) => { from.push(k); at.push(us[j] + du, vs[j] + dv); });
  }
  return { from, at };
}

function extend(a: Float32Array, size: number, from: number[]) {
  if (!from.length) return a;
  const out = new Float32Array(a.length + from.length * size);
  out.set(a);
  from.forEach((f, i) => out.set(a.subarray(f * size, f * size + size), a.length + i * size));
  return out;
}

function wrapped(g: BufferGeometry): BufferGeometry | undefined {
  const of = (n: string) => g.getAttribute(n).array as Float32Array, index = g.index!.array as Uint32Array, { from, at } = wrap(of("uv"), index);
  if (!from.length) return undefined;
  const uv = of("uv"), more = new Float32Array(uv.length + at.length), all = new Uint32Array(index.length + from.length), out = new BufferGeometry();
  more.set(uv); more.set(at, uv.length);
  all.set(index); from.forEach((_, i) => { all[index.length + i] = uv.length / 2 + i; });
  for (const n of ["position", "normal"]) out.setAttribute(n, new BufferAttribute(extend(of(n), 3, from), 3));
  out.setAttribute("uv", new BufferAttribute(more, 2));
  out.setIndex(new BufferAttribute(all, 1));
  out.computeBoundingBox();
  return out;
}

export function readModel(buffer: ArrayBuffer): Model {
  const n = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n))) as { model: string; min: number[]; max: number[]; gear?: boolean; tank?: boolean; eye?: [number, number, number]; sets: RawSet[] };
  const at = 4 + n;
  const sets: PartSet[] = [], army = camouflaged(head.sets);
  head.sets.forEach((s, i) => {
    const f = (o: number, c: number) => new Float32Array(buffer.slice(at + o, at + o + c * 4));
    const raw = new Uint32Array(buffer.slice(at + s.index, at + s.index + s.indices * 4));
    const parts: RawPart[] = [];
    const kept: Uint32Array[] = [];
    let start = 0;
    for (const p of s.parts) {
      if (NEVER.test(p.node)) continue;
      kept.push(raw.subarray(p.start, p.start + p.count));
      parts.push({ node: p.node, start, count: p.count, ...(p.hidden ? { hidden: true } : {}) });
      start += p.count;
    }
    if (!start) return;
    const joined = new Uint32Array(start);
    kept.reduce((o, k) => (joined.set(k, o), o + k.length), 0);

    let uv = f(s.uv, s.vertices * 2);
    const fixed = untile(uv, joined);
    const position = extend(f(s.position, s.vertices * 3), 3, fixed.extraFrom);
    const normal = extend(f(s.norm, s.vertices * 3), 3, fixed.extraFrom);
    const down = s.down && { position: new BufferAttribute(extend(f(s.down[0], s.vertices * 3), 3, fixed.extraFrom), 3), normal: new BufferAttribute(extend(f(s.down[1], s.vertices * 3), 3, fixed.extraFrom), 3) };
    if (fixed.extraUv.length) {
      const more = new Float32Array(uv.length + fixed.extraUv.length);
      more.set(uv);
      more.set(fixed.extraUv, uv.length);
      uv = more;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(position, 3));
    geometry.setAttribute("normal", new BufferAttribute(normal, 3));
    geometry.setAttribute("uv", new BufferAttribute(uv, 2));
    if (s.camo_uv !== undefined) geometry.setAttribute("camo", new BufferAttribute(extend(f(s.camo_uv, s.vertices * 2), 2, fixed.extraFrom), 2));
    geometry.setIndex(new BufferAttribute(fixed.index, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    if (head.eye) {
      // One part for each texture, so its name alone is a key that outlives an update of the game.
      const key = s.texture ? `${INSIDE}${s.texture}${s.cutout ? "!" : ""}` : `${INSIDE}#${i}`;
      sets.push({ key, texture: s.texture, normal: s.normal, role: s.texture ? "cockpit" : "glass", cutout: s.cutout, blend: s.blend, opacity: s.opacity, geometry, paint: s.texture ? wrapped(geometry) : undefined, parts, area: area(position, fixed.index), shared: s.shared, down: null, pane: s.pane, kind: s.kind });
      return;
    }
    if (head.tank) {
      const gone = parts.every((p) => p.hidden);
      if (gone && !s.texture) return;
      const role: Role = gone ? "stores" : !s.texture ? "glass" : army.has(s) ? "body" : "details";
      sets.push({ key: `${s.texture || "glass"}#${i}`, texture: s.texture, normal: s.normal, role, cutout: s.cutout, blend: s.blend, opacity: s.opacity, geometry, parts, area: area(position, fixed.index), shared: s.shared, down: null, camo: s.camo, ao: s.ao, army: army.has(s) });
      return;
    }
    const hung = STORES.test(s.texture) || parts.every((p) => HUNG.test(p.node));
    const role: Role = !s.texture ? "glass" : COCKPIT.test(s.texture) ? "cockpit" : hung ? "stores" : s.shared ? "details" : "body";
    sets.push({ key: `${s.texture || "glass"}#${i}`, texture: s.texture, normal: s.normal, role, cutout: s.cutout, blend: s.blend, opacity: s.opacity, geometry, parts, area: area(position, fixed.index), shared: s.shared, down });
  });

  if (head.eye) return { name: head.model, min: head.min, max: head.max, sets, gear: false, eye: head.eye };

  if (head.tank) return { name: head.model, min: head.min, max: head.max, sets, gear: false, tank: true };

  // The skin is whatever covers a real share of the outside; the rest of the aircraft's own textures are fittings.
  const outside = sets.filter((s) => s.role === "body" || s.role === "details");
  const largest = Math.max(...outside.map((s) => s.area), 0);
  for (const s of outside) s.role = s.area >= largest * (s.role === "body" ? 0.05 : 0.5) ? "body" : "details";
  return { name: head.model, min: head.min, max: head.max, sets: hangers(sets), gear: !!head.gear };
}

/** Farther than this from the body, a fitting is not attached to it. */
const LOOSE = 0.09;
/** Gunners' stations and hatches under a wing or in a belly. */
const OWN = /^(gun|hatch|seat|door)\d*/;

/**
 * Launch rails, gun pods and their barrels often use a texture whose name says nothing about hanging. What gives them
 * away is that they touch nothing, because the pylon that holds them is itself a store, and that there is wing or
 * fuselage right above them, or that they sit on a store themselves. Seats and a gunner's gun touch no painted part either, but only sky is above those.
 */
export function hangers(sets: PartSet[]): PartSet[] {
  const loose = sets.filter((s) => s.role === "details" && s.shared), body = sets.filter((s) => s.role === "body");
  if (!loose.length || !body.length) return sets;
  const stores = sets.filter((s) => s.role === "stores");
  for (const s of [...body, ...stores]) s.geometry.boundsTree ??= new MeshBVH(s.geometry, { indirect: true });
  const p = new Vector3(), out: PartSet[] = [];
  const attached = (s: PartSet, part: RawPart, to: PartSet[]) => {
    const P = s.geometry.getAttribute("position"), I = s.geometry.index!, step = Math.max(1, Math.floor(part.count / 90));
    for (let i = part.start; i < part.start + part.count; i += step) {
      p.fromBufferAttribute(P, I.getX(i));
      if (to.some((b) => (b.geometry.boundsTree as MeshBVH).closestPointToPoint(p, undefined, 0, LOOSE))) return true;
    }
    return false;
  };
  const up = new Ray(new Vector3(), new Vector3(0, 1, 0));
  const covered = (s: PartSet, part: RawPart) => {
    const P = s.geometry.getAttribute("position"), I = s.geometry.index!, lo = new Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate();
    for (let i = part.start; i < part.start + part.count; i++) { p.fromBufferAttribute(P, I.getX(i)); lo.min(p); hi.max(p); }
    // A barrel may reach out in front of the wing, so look up from its ends too.
    return [0.5, 0.1, 0.9].some((k) => { up.origin.addVectors(lo, hi).multiplyScalar(0.5); up.origin.x = lo.x + (hi.x - lo.x) * k; return body.some((b) => (b.geometry.boundsTree as MeshBVH).raycastFirst(up, DoubleSide)); });
  };
  for (const s of sets) {
    const off = loose.includes(s) ? s.parts.filter((x) => !OWN.test(x.node) && !attached(s, x, body) && (covered(s, x) || attached(s, x, stores))) : [];
    if (!off.length) { out.push(s); continue; }
    if (off.length === s.parts.length) { s.role = "stores"; out.push(s); continue; }
    const pick = (parts: RawPart[], key: string, role: Role): PartSet => {
      const I = s.geometry.index!.array as Uint32Array, index = new Uint32Array(parts.reduce((n, x) => n + x.count, 0)), geometry = new BufferGeometry(), moved: RawPart[] = [];
      let at = 0;
      for (const x of parts) { index.set(I.subarray(x.start, x.start + x.count), at); moved.push({ ...x, start: at }); at += x.count; }
      for (const n of ["position", "normal", "uv"]) geometry.setAttribute(n, s.geometry.getAttribute(n));
      geometry.setIndex(new BufferAttribute(index, 1));
      geometry.computeBoundingBox(); geometry.computeBoundingSphere();
      return { ...s, key, role, geometry, parts: moved, area: area(geometry.getAttribute("position").array as Float32Array, index) };
    };
    out.push(pick(s.parts.filter((x) => !off.includes(x)), s.key, "details"), pick(off, `${s.key}+`, "stores"));
  }
  return out;
}
