import { bytes, call } from "../api.ts";
import { COMMON, inside, type Coat, type Decal, type Layer, type Shape, type Style, type Tape } from "../engine/types.ts";
import { say } from "../i18n.ts";
import { newId, useApp } from "../state.ts";
import { stage } from "./StageHost.tsx";
import { tapeUp } from "./tape.ts";

type Made = Pick<Decal, "text" | "shape" | "tape" | "detail"> & { name: string; image: string; aspect: number; height?: number; width?: number };

function place(m: Made, at?: { clientX: number; clientY: number }, spot?: ReturnType<NonNullable<typeof stage>["placement"]>) {
  const s = useApp.getState();
  const p = spot ?? stage?.placement(at);
  if (!p) return s.set({ notice: { text: say("missAircraft"), bad: false } });
  const { height, width, ...rest } = m, area = 1 / Math.sqrt(Math.max(0.3, m.aspect));
  const layer: Decal = {
    ...COMMON, ...rest, id: newId(), kind: "decal", position: p.position, normal: p.normal, up: p.up,
    // A cockpit is small, and a picture in it is on one thing.
    width: width ?? (height ? (p.inside ? 0.035 : height) / m.aspect : (p.inside ? 0.18 : 1.2) * area), flip: false, mirror: false, sets: p.inside ? [p.set] : [...new Set([p.set, ...stage!.unlocked()])],
  };
  s.edit((l) => [...l, layer]);
  s.set({ selected: layer.id, tool: "move" });
}

const keep = async (blob: Blob) => call<string>("add_image", {}, new Uint8Array(await blob.arrayBuffer()));
const png = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("canvas"))), "image/png"));

export async function addImage(file: Blob & { name?: string }, at?: { clientX: number; clientY: number }) {
  // The drop event is recycled once we await.
  const spot = at && { clientX: at.clientX, clientY: at.clientY };
  try {
    const bmp = await createImageBitmap(file);
    const aspect = bmp.height / bmp.width;
    bmp.close();
    place({ image: await keep(file), aspect, name: (file.name ?? "").replace(/\.[^.]+$/, "").slice(0, 40), detail: 0.35 }, spot);
  } catch (e) { useApp.getState().fail(e); }
}

/** Sit down in the cockpit, or get up. The brush takes the size that suits the place. */
let outer = 0;
export async function sit(on: boolean): Promise<boolean> {
  const s = useApp.getState();
  if (on === (s.seat === "in")) return true;
  const swap = (radius: number) => useApp.setState((x) => ({ brush: { ...x.brush, radius } }));
  if (!on) { stage?.rise(); if (outer) swap(outer); outer = 0; return true; }
  useApp.setState({ seat: "coming" });
  try {
    if (await stage?.sit()) { outer = useApp.getState().brush.radius; swap(Math.min(outer, 0.012)); return true; }
    useApp.setState({ seat: "", notice: { text: say("noCockpit"), bad: false } });
  } catch (e) { useApp.setState({ seat: "" }); s.fail(e); }
  return false;
}

/** Longest side of a taped picture, with its tape, in metres. */
const PRINT = 0.24;
export async function addTaped(file: Blob & { name?: string }, tape: Tape = { color: "white", how: "corners", edge: true }) {
  try {
    const photo = await createImageBitmap(file), c = tapeUp(photo, tape), aspect = c.height / c.width, width = aspect > 1 ? PRINT / aspect : PRINT;
    photo.close();
    const [image, own] = await Promise.all([png(c).then(keep), keep(file)]);
    const made: Made = { image, aspect, name: (file.name ?? "").replace(/\.[^.]+$/, "").slice(0, 40), detail: 0, tape: { ...tape, photo: own } };
    const spot = (await sit(true)) ? stage?.tapeSpot(width, width * aspect) : null;
    // Where there is no cockpit it still goes up, on the outside, at a size that can be seen there.
    place(spot ? { ...made, width } : made, undefined, spot ?? undefined);
  } catch (e) { useApp.getState().fail(e); }
}
/** Other tape, or another picture under it. It stays where it is and as large as it was. */
export async function retape(l: Decal, change: Partial<Tape>, file?: Blob) {
  try {
    const { photo, ...was } = l.tape!, tape = { ...was, ...change }, from = file ?? new Blob([await bytes("image", { name: photo })]);
    const bmp = await createImageBitmap(from), c = tapeUp(bmp, tape), aspect = c.height / c.width;
    bmp.close();
    const [image, own] = await Promise.all([png(c).then(keep), file ? keep(file) : photo]);
    useApp.getState().patch(l.id, { image, aspect, width: Math.sqrt((l.width * l.width * l.aspect) / aspect), tape: { ...tape, photo: own }, ...(file ? { erased: undefined } : {}) });
  } catch (e) { useApp.getState().fail(e); }
}

/** Show a layer where it is: in the cockpit or outside. */
export async function show(l: Layer) {
  if (l.kind !== "decal" || !inside(l.sets)) return;
  if (await sit(true)) stage?.lookAt(l);
}

export const remove = (l: Layer) => { const s = useApp.getState(); s.edit((all) => all.filter((x) => x.id !== l.id)); s.set({ selected: null }); };
export function duplicate(l: Layer) {
  const s = useApp.getState(), id = newId(), n = { ...l, id } as Layer;
  if (n.kind === "decal") n.position = [n.position[0] - n.width * 0.6, n.position[1], n.position[2]];
  s.edit((all) => { const i = all.findIndex((x) => x.id === l.id); return [...all.slice(0, i + 1), n, ...all.slice(i + 1)]; });
  s.set({ selected: id });
}
/** A copy of its own on the other side of the aircraft, readable there, and the view goes with it. */
export function copyAcross(l: Decal) {
  const s = useApp.getState(), id = newId(), over = (v: Decal["position"]): Decal["position"] => [v[0], v[1], -v[2]];
  const n: Decal = { ...l, id, mirror: false, position: over(l.position), normal: over(l.normal), up: over(l.up), sets: stage?.opposite(l) ?? l.sets };
  // With both sides switched on the second one is there already: now they are two.
  s.edit((all) => all.flatMap((x) => (x.id === l.id ? [{ ...l, mirror: false }, n] : [x])));
  s.set({ selected: id, tool: "move" });
  stage?.cross();
}

export const FONTS = ["Inter", "IBM Plex Mono", "Bahnschrift", "Impact", "Stencil", "Georgia"];

async function letters(t: NonNullable<Decal["text"]>) {
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  const font = `600 240px "${t.font}", "Inter", sans-serif`;
  await document.fonts.load(font);
  g.font = font;
  const m = g.measureText(t.value);
  const up = Math.ceil(m.actualBoundingBoxAscent), down = Math.ceil(m.actualBoundingBoxDescent), left = Math.ceil(m.actualBoundingBoxLeft);
  c.width = Math.min(8192, left + Math.ceil(m.actualBoundingBoxRight) + 24);
  c.height = up + down + 24;
  g.font = font;
  g.fillStyle = t.color;
  g.fillText(t.value, left + 12, up + 12);
  return { image: await keep(await png(c)), aspect: c.height / c.width };
}

export async function addText(t: NonNullable<Decal["text"]>, replace?: Decal) {
  try {
    const r = await letters(t), s = useApp.getState();
    // Same letter height, whatever the length.
    if (replace) s.patch(replace.id, { ...r, width: (replace.width * replace.aspect) / r.aspect, text: t, name: t.value });
    else place({ ...r, name: t.value, text: t, detail: 0.35, height: 0.42 });
  } catch (e) { useApp.getState().fail(e); }
}

export const SHAPES: Record<Shape, number> = { band: 0.22, stripes: 0.5, disc: 1, ring: 1, triangle: 0.866, chevron: 0.8, star: 1, hazard: 0.16, arrow: 0.6 };

/** Draw a shape into a box of `w` pixels. Also used for the small pictures in the menu. */
export function drawShape(c: HTMLCanvasElement, kind: Shape, color: string, w: number) {
  const h = Math.round(w * SHAPES[kind]), g = c.getContext("2d")!;
  c.width = w; c.height = h;
  g.fillStyle = g.strokeStyle = color;
  const poly = (...p: number[]) => { g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i] * w, p[i + 1] * h); g.closePath(); g.fill(); };
  if (kind === "band") g.fillRect(0, 0, w, h);
  else if (kind === "stripes") for (let i = 0; i < 3; i++) g.fillRect(0, (h / 5) * i * 2, w, h / 5);
  else if (kind === "disc") { g.beginPath(); g.arc(w / 2, h / 2, w / 2 - 1, 0, 7); g.fill(); }
  else if (kind === "ring") { g.lineWidth = w * 0.16; g.beginPath(); g.arc(w / 2, h / 2, w * 0.41, 0, 7); g.stroke(); }
  else if (kind === "triangle") poly(0.5, 0, 1, 1, 0, 1);
  else if (kind === "chevron") poly(0, 0, 0.45, 0, 1, 0.5, 0.45, 1, 0, 1, 0.55, 0.5);
  else if (kind === "star") poly(...Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.19 : 0.5; return [0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]; }).flat());
  else if (kind === "arrow") poly(0, 0.32, 0.58, 0.32, 0.58, 0, 1, 0.5, 0.58, 1, 0.58, 0.68, 0, 0.68);
  else for (let x = -h; x < w; x += h * 0.9) { g.beginPath(); g.moveTo(x + h, 0); g.lineTo(x + h * 1.42, 0); g.lineTo(x + h * 0.42, h); g.lineTo(x, h); g.closePath(); g.fill(); }
}

export async function addShape(kind: Shape, color = useApp.getState().brush.color, replace?: Decal) {
  try {
    const c = document.createElement("canvas");
    drawShape(c, kind, color, 1024);
    const image = await keep(await png(c)), s = useApp.getState();
    if (replace) s.patch(replace.id, { image, shape: { kind, color } });
    else place({ image, aspect: SHAPES[kind], name: say(`shape_${kind}`), shape: { kind, color }, detail: 0.5 });
  } catch (e) { useApp.getState().fail(e); }
}

const PALETTE: Record<Style, string[]> = {
  solid: [], blotch: ["#4c5a3c", "#6b6a45", "#2e3328"], splinter: ["#6f7c86", "#8d9499", "#3a4148"], digital: ["#5d656b", "#8d9499", "#3a4148", "#23282d"],
  tiger: ["#a08a63", "#2e2a24", "#5b4c36"], triangles: ["#17171c", "#34343b", "#24242b", "#e2622a"], fade: ["#23405e", "#8d9499"],
};
export const paletteFor = (s: Style) => (s === "solid" ? [useApp.getState().brush.color] : PALETTE[s]);

export function addCoat(style: Style = "solid") {
  const s = useApp.getState();
  const layer: Coat = { ...COMMON, id: newId(), kind: "coat", name: "", detail: 1, style, colors: paletteFor(style), scale: 1.6, soft: style === "blotch" || style === "fade" ? 0.3 : 0, seed: 1, angle: 0, sets: stage?.unlocked() ?? [] };
  // Under everything painted so far, over other coats.
  s.edit((l) => { const at = l.findLastIndex((x) => x.kind === "coat") + 1; return [...l.slice(0, at), layer, ...l.slice(at)]; });
  s.set({ selected: layer.id, tool: "move" });
}

export function addPaint() {
  const s = useApp.getState(), id = newId();
  s.edit((l) => [...l, { ...COMMON, id, kind: "paint", name: "", strokes: [] }]);
  s.set({ selected: id, tool: "brush" });
}
