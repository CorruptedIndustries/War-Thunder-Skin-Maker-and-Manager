import { create } from "zustand";
import { call, type ProjectInfo, type Replace, type Skin, type Status, type Vehicle } from "./api.ts";
import type { Brush, Facts, Outline, PartInfo, Tool, ViewMode } from "./engine/stage.ts";
import { FIRST_LIGHT, type Lighting } from "./engine/light.ts";
import { firstLanguage, gameLanguage } from "./languages.ts";
import { useLive } from "./live.ts";
import { pretty, wornBy, type Chosen, type Pick as Picked, type Worn } from "./wardrobe.ts";
import { COMMON, upgrade, type Layer, type Paint, type Project, type Stroke } from "./engine/types.ts";

export type Screen = "planes" | "projects" | "library" | "live" | "editor";
/** `game`: laid out and coloured like War Thunder's own menus. `house`: a look of its own, set aside for now. */
export type Look = "house" | "game";
type History = { past: Layer[][]; future: Layer[][] };

const uid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);
const LIMIT = 200;
/** Small choices that outlive the window. Declared as functions because modules that import each other read them while loading. */
export function kept<T>(key: string, other: T): T { try { return (JSON.parse(localStorage.getItem(`hangar.${key}`) ?? "null") as T) ?? other; } catch { return other; } }
export function keep(key: string, v: unknown) { localStorage.setItem(`hangar.${key}`, JSON.stringify(v)); }

type App = {
  lang: string;
  look: Look;
  screen: Screen;
  status: Status | null;
  vehicles: Vehicle[];
  skins: Skin[] | null;
  /** The aircraft on show, by id: the same one in both looks and in the library. */
  pick: string;
  /** What the game has selected for each vehicle, and what was picked here instead. */
  chosen: Chosen;
  picks: Record<string, Picked>;
  /** Snow in the hangar, or nothing chosen: then as the game has it at this time of year. */
  winter: boolean | null;
  /** The panel of skins beside the aircraft is open. */
  racked: boolean;
  projects: ProjectInfo[] | null;
  notice: { text: string; bad: boolean; path?: string } | null;
  /** How the aircraft is shown: its name behind it, its wheels out, slowly turning. */
  named: boolean;
  wheels: boolean;
  turning: boolean;
  /** Vehicle ids. `recent` is what was painted last, newest first. */
  favourites: string[];
  recent: string[];

  /** What the 3D view shows outside the editor. */
  viewing: { key: string; model: string; name: string; base: Project["base"] } | null;
  project: Project | null;
  history: History;
  selected: string | null;
  /** In the pilot's seat, or on the way there. */
  seat: "" | "coming" | "in";
  /** The menu of a layer, where it was asked for. */
  menu: { id: string; x: number; y: number } | null;
  saved: "saved" | "saving";
  tool: Tool;
  brush: Brush;
  mode: ViewMode;
  lighting: Lighting;
  parts: PartInfo[];
  flat: string;
  shared: boolean;
  progress: { done: number; of: number } | null;
  facts: Facts | null;
  outline: Outline | null;
  /** Changes when a different aircraft or base has to be loaded. */
  loadKey: string;

  set(p: Partial<App>): void;
  fail(e: unknown): void;
  show(p: Partial<Pick<App, "named" | "wheels" | "turning" | "racked">>): void;
  favour(id: string): void;
  start(): Promise<void>;
  /** Each look remembers its own light. */
  setLook(look: Look): void;
  setLight(light: Lighting): void;
  choose(vehicle: string): void;
  /** Dress an aircraft: a skin's id, or nothing for the standard paint. */
  wear(vehicle: string, skin: string): void;
  worn(vehicle: string): Worn;
  /** Start painting on what the aircraft wears now; the skin itself is never touched. */
  paint(v: Vehicle): Promise<void>;
  refreshSkins(): Promise<void>;
  refreshProjects(): Promise<void>;
  /** WT Live, searching for one aircraft. */
  openLive(v: Vehicle): void;
  open(v: Vehicle, base?: Project["base"], title?: string): void;
  openProject(id: string): Promise<void>;
  /** One undoable change. */
  edit(fn: (l: Layer[]) => Layer[], options?: { quiet?: boolean }): void;
  /** Close a run of quiet changes (a drag) into one undo step. */
  settle(before: Layer[]): void;
  undo(): void;
  redo(): void;
  patch(id: string, change: Partial<Layer>, quiet?: boolean): void;
  addStroke(layer: string, s: Stroke): void;
  /** The layer the brush draws on: the selected paint layer, or a new one on top. */
  paintLayer(): string;
  rename(title: string): void;
  save(): Promise<void>;
};

export const newId = uid;
/** Whether the second look can be chosen. The checks still open it, with VITE_HOUSE=1. */
export const HOUSE = import.meta.env.VITE_HOUSE === "1";
const FIRST: Look = !HOUSE || localStorage.getItem("hangar.look") === "game" ? "game" : "house";
let timer = 0;

export const useApp = create<App>((set, get) => ({
  lang: firstLanguage(),
  look: FIRST,
  screen: "planes",
  status: null,
  vehicles: [],
  skins: null,
  pick: kept("pick", ""),
  chosen: {},
  picks: kept("picks", {}),
  winter: kept("winter", null),
  racked: kept("racked", innerWidth >= 1200),
  projects: null,
  notice: null,
  named: kept("named", true),
  wheels: kept("wheels", true),
  turning: false,
  favourites: kept("favourites", []),
  recent: kept("recent", []),

  viewing: null,
  project: null,
  history: { past: [], future: [] },
  selected: null,
  seat: "",
  menu: null,
  saved: "saved",
  tool: "move",
  brush: { color: "#e2622a", radius: 0.12, hardness: 0.7, opacity: 1, mirror: false, spray: 0, steady: 12 },
  mode: "3d",
  lighting: kept(`light.${FIRST}`, FIRST_LIGHT[FIRST]),
  parts: [],
  flat: "",
  shared: false,
  progress: null,
  facts: null,
  outline: null,
  loadKey: "",

  set: (p) => set(p),
  fail: (e) => { console.error(e); set({ notice: { text: e instanceof Error ? e.message : String(e), bad: true } }); },

  show(p) { set(p); for (const k of ["named", "wheels", "racked"] as const) if (k in p) keep(k, p[k]); },
  favour(id) { const f = get().favourites, next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id]; set({ favourites: next }); keep("favourites", next); },

  async start() {
    try {
      const status = await call<Status>("status");
      set({ status });
      if (!status.game) return;
      const skins = get().refreshSkins();
      set({ vehicles: await call<Vehicle[]>("vehicles", { language: gameLanguage(get().lang) }) });
      await Promise.all([skins, get().refreshProjects()]);
      // The page can be taken down from outside (graphics overlays, driver resets). Carry on where it was.
      if (status.resume && get().screen !== "editor" && get().projects?.some((p) => p.id === status.resume)) await get().openProject(status.resume);
    } catch (e) { get().fail(e); }
  },
  async refreshSkins() {
    try { const [skins, chosen] = await Promise.all([call<Skin[]>("skins"), call<Chosen>("chosen").catch(() => ({}))]); set({ skins, chosen }); } catch (e) { get().fail(e); }
  },
  async refreshProjects() { try { set({ projects: await call<ProjectInfo[]>("projects") }); } catch (e) { get().fail(e); } },

  setLook(look) { set({ look, lighting: kept(`light.${look}`, FIRST_LIGHT[look]) }); },
  setLight(lighting) { set({ lighting }); keep(`light.${get().look}`, lighting); },
  choose(id) { if (get().pick === id) return; set({ pick: id }); keep("pick", id); },
  worn: (vehicle) => wornBy(vehicle, get().skins, get().chosen, get().picks),
  wear(vehicle, skin) {
    const { picks, chosen } = get(), game = chosen[vehicle] ?? null, { [vehicle]: _, ...rest } = picks;
    // The game's own choice needs no note, so it goes on being followed.
    const next = game !== null && game.toLowerCase() === skin.toLowerCase() ? rest : { ...rest, [vehicle]: { skin, game } };
    set({ picks: next }); keep("picks", next);
  },
  async paint(v) {
    const { skin } = get().worn(v.id);
    if (!skin) return get().open(v);
    try {
      const map = await call<Replace[]>("skin_map", { id: skin.id, vehicle: v.id });
      get().open(v, { skin: skin.id, files: Object.fromEntries(map.map((r) => [r.from, r.to])) }, `${pretty(skin.name)} 2`);
    } catch (e) { get().fail(e); }
  },

  openLive(v) { set({ screen: "live", viewing: null }); void useLive.getState().openFor(v); },
  open(v, base = null, title) {
    const recent = [v.id, ...get().recent.filter((x) => x !== v.id)].slice(0, 12);
    set({ recent }); keep("recent", recent);
    const project: Project = { id: uid(), title: title ?? v.short, vehicle: v.id, model: v.model, base, layers: [], version: 2 };
    set({ project, history: { past: [], future: [] }, selected: null, screen: "editor", tool: "move", mode: "3d", loadKey: project.id, saved: "saved", shared: false });
  },
  async openProject(id) {
    try {
      const project = upgrade(await call<Project>("project", { id }));
      set({ project, history: { past: [], future: [] }, selected: null, screen: "editor", tool: "move", mode: "3d", loadKey: project.id, saved: "saved", shared: false });
    } catch (e) { get().fail(e); }
  },

  edit(fn, options) {
    const { project, history } = get();
    if (!project) return;
    const layers = fn(project.layers);
    if (layers === project.layers) return;
    set({
      project: { ...project, layers },
      history: options?.quiet ? history : { past: [...history.past.slice(-LIMIT), project.layers], future: [] },
      saved: "saving",
    });
    clearTimeout(timer);
    timer = window.setTimeout(() => void get().save(), 900);
  },
  settle(before) {
    const { project, history } = get();
    if (project && before !== project.layers) set({ history: { past: [...history.past.slice(-LIMIT), before], future: [] } });
  },
  undo() {
    const { project, history: h } = get();
    const was = h.past.at(-1);
    if (!project || !was) return;
    set({ history: { past: h.past.slice(0, -1), future: [project.layers, ...h.future] } });
    get().edit(() => was, { quiet: true });
  },
  redo() {
    const { project, history: h } = get();
    const next = h.future[0];
    if (!project || !next) return;
    set({ history: { past: [...h.past, project.layers], future: h.future.slice(1) } });
    get().edit(() => next, { quiet: true });
  },
  patch: (id, change, quiet) => get().edit((l) => l.map((x) => (x.id === id ? ({ ...x, ...change } as Layer) : x)), { quiet }),
  addStroke: (layer, s) => get().edit((l) => l.map((x) => (x.id !== layer ? x : x.kind === "paint" ? { ...x, strokes: [...x.strokes, s] }
    // A picture keeps what was taken out of it in its own plane, where the parts of the aircraft mean nothing.
    : { ...x, erased: [...(x.erased ?? []), x.kind === "decal" ? { ...s, sets: [] } : s] }))),
  paintLayer() {
    const { project, selected } = get();
    const l = project?.layers ?? [];
    const use = l.find((x): x is Paint => x.id === selected && x.kind === "paint" && !x.locked) ?? (l.at(-1)?.kind === "paint" && !l.at(-1)!.locked ? l.at(-1)! : null);
    if (use) { if (use.id !== selected) set({ selected: use.id }); return use.id; }
    const layer: Paint = { ...COMMON, id: uid(), kind: "paint", name: "", strokes: [] };
    // Not an undo step by itself: undoing the first stroke should not leave a second click for the empty layer.
    get().edit((x) => [...x, layer], { quiet: true });
    set({ selected: layer.id });
    return layer.id;
  },
  rename(title) {
    const { project } = get();
    if (!project) return;
    set({ project: { ...project, title }, saved: "saving" });
    clearTimeout(timer);
    timer = window.setTimeout(() => void get().save(), 900);
  },
  async save() {
    clearTimeout(timer);
    const { project } = get();
    if (!project) return;
    try {
      await call("save_project", { id: project.id }, new TextEncoder().encode(JSON.stringify(project)));
      if (get().project === project) set({ saved: "saved" });
    } catch (e) { get().fail(e); }
  },
}));

// Keep the shell informed of what is open, for the case above.
useApp.subscribe((s, was) => { const id = s.screen === "editor" ? s.project?.id ?? null : null; if (id !== (was.screen === "editor" ? was.project?.id ?? null : null)) void call("editing", { id }).catch(() => {}); });
