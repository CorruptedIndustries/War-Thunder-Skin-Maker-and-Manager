import { TAPES, type Tape } from "../engine/types.ts";

/** Light, body and shade of each tape, and how strongly its cloth shows. */
const LOOK: Record<Tape["color"], { light: string; body: string; shade: string; cloth: number }> = {
  white: { light: "#ffffff", body: "#eceae2", shade: "#cfccc1", cloth: 0.1 },
  silver: { light: "#dfe4e7", body: "#a9b0b5", shade: "#80878d", cloth: 0.2 },
  black: { light: "#4a4c50", body: "#232427", shade: "#121315", cloth: 0.24 },
  yellow: { light: "#ffe27a", body: "#f0bf2c", shade: "#c8921a", cloth: 0.12 },
};
export const tapeColor = (c: (typeof TAPES)[number]) => LOOK[c].body;

/** The same tape every time for the same picture, or it would change under the hand. */
function dice(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** One strip, torn off at both ends, lying along x. */
function strip(long: number, wide: number, color: Tape["color"], seed: number) {
  const c = document.createElement("canvas"), g = c.getContext("2d")!, r = dice(seed), { light, body, shade, cloth } = LOOK[color];
  c.width = Math.ceil(long); c.height = Math.ceil(wide);
  const teeth = 9, bite = wide * 0.13, edge: [number, number][] = [];
  for (let i = 0; i <= teeth; i++) edge.push([bite * (0.15 + r() * 0.85) * (i % 2 ? 1 : 0.35), (wide * i) / teeth]);
  for (let i = teeth; i >= 0; i--) edge.push([long - bite * (0.15 + r() * 0.85) * (i % 2 ? 0.35 : 1), (wide * i) / teeth]);
  g.beginPath(); edge.forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.clip();
  const sheen = g.createLinearGradient(0, 0, long * 0.06, wide);
  sheen.addColorStop(0, shade); sheen.addColorStop(0.1, body); sheen.addColorStop(0.34, light); sheen.addColorStop(0.58, body); sheen.addColorStop(0.92, body); sheen.addColorStop(1, shade);
  g.fillStyle = sheen; g.fillRect(0, 0, long, wide);
  // Cloth: threads both ways.
  const thread = Math.max(2, wide / 26);
  g.lineWidth = Math.max(0.6, thread * 0.3);
  for (let y = thread / 2; y < wide; y += thread) { g.strokeStyle = `rgb(0 0 0 / ${cloth * (0.5 + r() * 0.5)})`; g.beginPath(); g.moveTo(0, y); g.lineTo(long, y); g.stroke(); }
  for (let x = thread / 2; x < long; x += thread) { g.strokeStyle = `rgb(255 255 255 / ${cloth * (0.3 + r() * 0.6)})`; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, wide); g.stroke(); }
  // Wrinkles, where a thumb pressed it down.
  for (let i = 0; i < 7; i++) {
    const x = long * (0.08 + r() * 0.84), lean = (r() - 0.5) * wide * 0.9, y = r() * wide * 0.5, to = y + wide * (0.25 + r() * 0.5);
    for (const [off, ink] of [[0, `rgb(0 0 0 / ${0.1 + r() * 0.1})`], [Math.max(1, wide * 0.02), `rgb(255 255 255 / ${0.18 + r() * 0.2})`]] as const) {
      g.strokeStyle = ink; g.lineWidth = Math.max(1, wide * 0.018); g.beginPath(); g.moveTo(x + off, y); g.quadraticCurveTo(x + lean * 0.3 + off, (y + to) / 2, x + lean + off, to); g.stroke();
    }
  }
  return c;
}

/** A picture held by strips of tape. The result has clear edges, for glass. */
export function tapeUp(photo: ImageBitmap, tape: Tape, seed = 7): HTMLCanvasElement {
  const k = Math.min(1, 1600 / Math.max(photo.width, photo.height)), w = Math.max(8, Math.round(photo.width * k)), h = Math.max(8, Math.round(photo.height * k));
  const less = Math.min(w, h), edge = tape.edge ? Math.round(less * 0.05) : 0, W = w + edge * 2, H = h + edge * 2, short = Math.min(W, H);
  const long = short * (tape.how === "top" ? 0.5 : 0.52), wide = Math.min(short * 0.17, long * 0.4), room = Math.ceil(wide * 0.95);
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = W + room * 2; c.height = H + room * 2;
  if (edge) { g.fillStyle = "#f6f4ee"; g.fillRect(room, room, W, H); }
  g.imageSmoothingQuality = "high";
  g.drawImage(photo, room + edge, room + edge, w, h);
  if (edge) { g.strokeStyle = "rgb(0 0 0 / .1)"; g.lineWidth = Math.max(1, less * 0.002); g.strokeRect(room + edge, room + edge, w, h); }
  const q = Math.PI / 4, [l, t, r, b] = [room, room, room + W, room + H], at: [number, number, number][] =
    tape.how === "top" ? [[c.width / 2, t + wide * 0.12, -0.05]]
      : tape.how === "four" ? [[l, t, -q], [r, t, q], [l, b, q], [r, b, -q]]
        : [[l, t, -q], [r, b, -q]];
  at.forEach(([x, y, turn], i) => {
    const s = strip(long, wide, tape.color, seed + i * 101), inset = tape.how === "top" ? 0 : wide * 0.22, px = x + (x < c.width / 2 ? inset : x > c.width / 2 ? -inset : 0), py = y + (tape.how === "top" ? 0 : y < c.height / 2 ? inset : -inset);
    const draw = (ctx: CanvasRenderingContext2D, dx: number, dy: number) => { ctx.save(); ctx.translate(px + dx, py + dy); ctx.rotate(turn + (i % 2 ? 0.05 : -0.04)); ctx.drawImage(s, -long / 2, -wide / 2); ctx.restore(); };
    // Its shadow falls on the picture only; beside that there is nothing but glass.
    g.save(); g.globalCompositeOperation = "source-atop"; g.shadowColor = "rgb(0 0 0 / .42)"; g.shadowBlur = wide * 0.16; g.shadowOffsetY = wide * 0.07; draw(g, 0, 0); g.restore();
    draw(g, 0, 0);
  });
  return c;
}
