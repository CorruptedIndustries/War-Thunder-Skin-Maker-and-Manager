/** How an aircraft stands: on its own wheels, tail down if that is how it was built, or not at all. */
import type { Model, PartSet } from "./model.ts";

/** The ground runs through (x, y) and rises towards the nose by `tilt` radians, measured in the aircraft's own frame. */
export type Stance = { x: number; y: number; tilt: number;
  /** `wheels`: it stands. `axle`: main wheels only, the other end needs holding up. `none`: nothing reaches the ground. */
  kind: "wheels" | "axle" | "none";
  /** Its tail was let down onto a skid, which is the last thing to try. */
  sunk?: boolean;
  /** Two long skids flat on the ground, which settles it: any wheel is then for pushing it around. */
  skids?: boolean;
  /** Where it touches the ground: along and across the aircraft. */
  touch: [number, number][] };

const FOOT = /gear|wh?eel|skid|shassi|chassis|(^|_)ski(_|\d|$)|float|poplav/, WHEEL = /wh?eel/;
/** Belly turrets are drawn in, hooks and blades of antennas bend: they may be lower than the tyres. */
const YIELDS = /gun|turret|hook|antenn/;
const RANK = { none: 0, axle: 1, wheels: 3 };
const worth = (s: Stance) => RANK[s.kind] - (s.sunk ? 1 : 0) + (s.skids ? 1 : 0);

/** The positions a set is shown at. */
export const places = (s: PartSet, down: boolean) => (down && s.down ? s.down.position : s.geometry.getAttribute("position"));

export function stance(model: Model, down: boolean): Stance {
  if (model.tank) return { x: (model.min[0] + model.max[0]) / 2, y: tracks(model), tilt: 0, kind: "wheels", touch: [] };
  // A gear door can hang lower than the tyre, so wheels go first; tail skids and floats have other names.
  const a = stands(model, down, WHEEL);
  const b = stands(model, down, FOOT);
  return worth(b) > worth(a) ? b : a;
}

/** The height a tank stands at: that of its tracks, or of its wheels when it has none. Chains and aprons may hang lower. */
function tracks(model: Model) {
  for (const name of [/^track_[lr]/, /^wheel_/]) {
    let low = Infinity;
    for (const s of model.sets) {
      const P = s.geometry.getAttribute("position"), I = s.geometry.index!;
      for (const p of s.parts) if (!p.hidden && name.test(p.node)) for (let i = p.start; i < p.start + p.count; i++) low = Math.min(low, P.getY(I.getX(i)));
    }
    if (low < Infinity) return low;
  }
  return model.min[1];
}

function stands(model: Model, down: boolean, names: RegExp): Stance {
  const { min, max } = model, long = max[0] - min[0], none: Stance = { x: (min[0] + max[0]) / 2, y: min[1], tilt: 0, kind: "none", touch: [] };
  const feet: [number, number, number][] = [], rest: [number, number][] = [];
  /** The height of the lowest single part that lies on the ground over a long stretch, as a skid does and a wheel does not. */
  let runner = Infinity;
  for (const s of model.sets) {
    // A few aircraft take the picture of their tyres from the cockpit's texture.
    if (s.role === "glass" || s.role === "stores") continue;
    const P = places(s, down).array, Q = s.geometry.getAttribute("position").array, I = s.geometry.index!.array;
    for (const p of s.parts) {
      const first = I[p.start] * 3, moved = down && !!s.down && Math.abs(P[first] - Q[first]) + Math.abs(P[first + 1] - Q[first + 1]) + Math.abs(P[first + 2] - Q[first + 2]) > 1e-3;
      const foot = names.test(p.node), inside = s.role === "cockpit";
      if (!foot && (moved || inside || YIELDS.test(p.node))) continue;
      for (let i = p.start; i < p.start + p.count; i++) { const n = I[i] * 3; if (foot) feet.push([P[n], P[n + 1], P[n + 2]]); else if (!FOOT.test(p.node)) rest.push([P[n], P[n + 1]]); }
      if (!foot || names !== FOOT) continue;
      let y = Infinity, from = Infinity, to = -Infinity;
      for (let i = p.start; i < p.start + p.count; i++) y = Math.min(y, P[I[i] * 3 + 1]);
      for (let i = p.start; i < p.start + p.count; i++) { const n = I[i] * 3; if (P[n + 1] < y + 0.06) { from = Math.min(from, P[n]); to = Math.max(to, P[n]); } }
      if (to - from > Math.max(1.8, long * 0.1)) runner = Math.min(runner, y);
    }
  }
  if (!feet.length) return none;

  // Seen from the side, the ground is the longest straight line under the feet: from the main wheels to the nose or tail wheel.
  feet.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull: [number, number, number][] = [];
  for (const p of feet) {
    while (hull.length > 1) { const [a, b] = [hull[hull.length - 2], hull[hull.length - 1]]; if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) <= 0) hull.pop(); else break; }
    hull.push(p);
  }
  let best = 0;
  for (let i = 1; i < hull.length - 1; i++) if (hull[i + 1][0] - hull[i][0] > hull[best + 1][0] - hull[best][0]) best = i;
  if (hull.length < 2) return none;
  let [a, b] = [hull[best], hull[best + 1]], kind: Stance["kind"] = "wheels";
  const low = feet.reduce((m, p) => (p[1] < m[1] ? p : m));
  // Skids are long and flat by themselves: standing level on those beats leaning back onto a tail guard.
  const patch = hull.filter((p) => p[1] - low[1] < 0.06), reach = patch.at(-1)![0] - patch[0][0], flat = reach > Math.max(1.1, long * 0.08);
  if (flat) [a, b] = [patch[0], patch.at(-1)!];
  if (b[0] - a[0] < Math.max(1.1, long * 0.08) || Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0])) > 0.38) { a = b = low; kind = "axle"; }
  let sunk = false, tilt = kind === "wheels" ? Math.atan2(b[1] - a[1], b[0] - a[0]) : 0;
  // One axle well in front of the middle and a skid without a name of its own: the tail sinks until it rests.
  if (kind === "axle" && a[0] > min[0] + long * 0.55) {
    let slope = -Infinity;
    for (const [x, y] of rest) if (x < a[0] - long * 0.3) slope = Math.max(slope, (y - a[1]) / (x - a[0]));
    if (slope < 0 && slope > -0.36) { tilt = Math.atan(slope); kind = "wheels"; sunk = true; }
  }
  const k = Math.tan(tilt);
  const above = (x: number, y: number) => y - (a[1] + (x - a[0]) * k);
  // It has to touch on the left and on the right, and nothing else may be in the ground.
  let left = false, right = false;
  const spots = new Map<string, [number, number, number]>();
  for (const [x, y, z] of feet) if (above(x, y) < 0.06) {
    if (z > 0.2) right = true;
    if (z < -0.2) left = true;
    const k = `${Math.round(x / 0.7)},${Math.round(z / 0.7)}`, s = spots.get(k) ?? [0, 0, 0];
    spots.set(k, [s[0] + x, s[1] + z, s[2] + 1]);
  }
  if (!left || !right) return none;
  let under = 0;
  for (const [x, y] of rest) if (above(x, y) < -0.04) under++;
  return under > rest.length * 0.0004 ? none : { x: a[0], y: a[1], tilt, kind, sunk, skids: flat && runner < low[1] + 0.1, touch: [...spots.values()].slice(0, 24).map(([x, z, n]) => [x / n, z / n]) };
}
