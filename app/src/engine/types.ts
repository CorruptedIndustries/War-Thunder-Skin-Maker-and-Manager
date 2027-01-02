import type { Replace } from "../api.ts";

export type Vec3 = [number, number, number];

/** A brush stroke in the aircraft's own space, so it can be redrawn at any texture size. */
export type Stroke = {
  color: string;
  radius: number;
  hardness: number;
  opacity: number;
  /** 0 is a solid line, 1 is separate droplets. */
  spray: number;
  erase: boolean;
  /** Also draw it on the other side of the aircraft. */
  mirror: boolean;
  /** x y z nx ny nz, repeated. */
  points: number[];
  /** Textures that were unlocked when it was painted. */
  sets: string[];
};

export const BLENDS = ["normal", "multiply", "screen", "overlay", "color", "add"] as const;
export type Blend = (typeof BLENDS)[number];
/** How the paint reflects. Written to the game's own surface texture, so it shows in the game too. */
export const FINISHES = ["keep", "matte", "satin", "gloss", "metal", "chrome"] as const;
export type Finish = (typeof FINISHES)[number];
export const STYLES = ["solid", "blotch", "splinter", "digital", "tiger", "triangles", "fade"] as const;
export type Style = (typeof STYLES)[number];

type Common = {
  id: string; name: string; visible: boolean; opacity: number; locked: boolean; blend: Blend; finish: Finish;
  /** How much of the panel lines and wear underneath shows through. */
  detail: number;
};
export type Coat = Common & {
  kind: "coat"; style: Style; colors: string[];
  /** Size of the pattern in metres. */
  scale: number; soft: number; seed: number;
  /** Degrees; for `fade`, 0 is top to bottom and 90 is nose to tail. */
  angle: number;
  /** What the eraser took away, on the aircraft. */
  erased?: Stroke[];
  sets: string[];
};
export type Paint = Common & { kind: "paint"; strokes: Stroke[] };
export type Shape = "band" | "stripes" | "disc" | "ring" | "triangle" | "chevron" | "star" | "hazard" | "arrow";
export const TAPES = ["white", "silver", "black", "yellow"] as const;
/** `corners`: across two opposite corners. `four`: across all of them. `top`: one strip from which it hangs. */
export const TAPINGS = ["corners", "four", "top"] as const;
export type Tape = { color: (typeof TAPES)[number]; how: (typeof TAPINGS)[number]; /** A white edge, as a printed photo has. */ edge: boolean };
/** Parts of the cockpit are told from the outside by the start of their key. */
export const INSIDE = "in:";
export const inside = (sets: string[]) => sets.some((k) => k.startsWith(INSIDE));
export type Decal = Common & {
  kind: "decal";
  image: string;
  /** Height divided by width. */
  aspect: number;
  position: Vec3;
  normal: Vec3;
  up: Vec3;
  width: number;
  flip: boolean;
  /** Upside down. */
  tip?: boolean;
  mirror: boolean;
  /** Set for lettering and shapes, so they stay editable. */
  text?: { value: string; font: string; color: string };
  shape?: { kind: Shape; color: string };
  /** A picture put up with strips of tape. `photo` is the picture by itself, so that the tape can be changed later. */
  tape?: Tape & { photo: string };
  /** What the eraser took out of the picture: in the picture's own plane, in widths from its middle, so the gaps go where the picture goes. */
  erased?: Stroke[];
  sets: string[];
};
export type Layer = Coat | Paint | Decal;

export const COMMON = { visible: true, opacity: 1, locked: false, blend: "normal", finish: "keep", detail: 0 } as const satisfies Partial<Common>;

/** The picture a skin lays over a tank is kept under the name of the tank's texture with this behind it: a skin may hold both. */
export const OVER = "@over";
/** What a skin brings, by the name of the texture it is for. */
export const filesOf = (map: Replace[]): Record<string, string> => Object.fromEntries(map.map((r) => [r.slot === "camo_skin_tex" ? r.from + OVER : r.from, r.to]));
export const replacesOf = (files: Record<string, string>): Replace[] => Object.entries(files).map(([k, to]) => (k.endsWith(OVER) ? { from: k.slice(0, -OVER.length), to, slot: "camo_skin_tex" } : { from: k, to }));

export type Project = {
  id: string;
  title: string;
  vehicle: string;
  model: string;
  /** Installed skin this one is painted over, or null for the game's own paint. */
  base: { skin: string; files: Record<string, string>; live?: boolean } | null;
  layers: Layer[];
  version: 2;
};

/** Projects saved by the first version had fewer settings per layer. */
export function upgrade(p: Omit<Project, "version"> & { version: number }): Project {
  const layers = (p.layers as (Layer & { color?: string })[]).map((l) => {
    const base = { ...COMMON, ...l };
    if (base.kind === "coat") { const { color, ...rest } = base; return { ...rest, style: rest.style ?? "solid", colors: rest.colors ?? [color ?? "#777777"], scale: rest.scale ?? 1.6, soft: rest.soft ?? 0, seed: rest.seed ?? 1, angle: rest.angle ?? 0 }; }
    if (base.kind === "paint") return { ...base, strokes: base.strokes.map((s) => ({ ...s, spray: s.spray ?? 0 })) };
    return base;
  });
  return { ...p, layers: layers as Layer[], version: 2 };
}
