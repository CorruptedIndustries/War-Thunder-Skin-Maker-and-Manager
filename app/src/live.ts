/** Skins shared on WT Live: what is being looked at, and the one being downloaded. */
import { create } from "zustand";
import { bytes, call, type Contents, type Lists, type Post, type Skin, type Vehicle } from "./api.ts";
import { fit, mentions, narrowing, NONE, query, type Key, type Only } from "./filters.ts";
import { say } from "./i18n.ts";
import { keep, kept, useApp } from "./state.ts";
import { tagsFor } from "./tree.ts";

export type Sort = "created" | "rating" | "downloads";
/** After this many pages in a row without one match the site is left alone until somebody asks for more. */
export const DRY = 4;
type Live = {
  /** What to search for, and how it is shown: an aircraft's name or the tags as typed. */
  tags: string[]; label: string; sort: Sort; days: number;
  /** The tags are one aircraft's spellings, not words somebody typed. */
  named: boolean;
  /** The site's filters: what is chosen, and what there is to choose. `none` when the site gave no lists. */
  only: Only; lists: Lists | "none" | null;
  posts: Post[]; page: number; more: boolean; busy: boolean; problem: string;
  /** Pages in a row that held nothing of the hashtags searched for. */
  dry: number;
  open: Post | null;
  contents: Record<number, Contents | "none">;
  got: { post: number; skins: Skin[] } | null;
  progress: { done: number; of: number; unpacking: boolean } | null;
  installed: Record<number, string[]>;
  find(change?: Partial<Pick<Live, "tags" | "label" | "named" | "sort" | "days" | "only">>): Promise<void>;
  /** Set one of the site's filters. */
  choose(key: Key, value: string): void;
  load(): Promise<void>;
  /** What is shared for one aircraft. */
  openFor(v: Vehicle): Promise<void>;
  next(further?: boolean): Promise<void>;
  look(p: Post | null): void;
  download(): Promise<void>;
  install(ids: string[]): Promise<void>;
};
let turn = 0, loading: Promise<void> | null = null;
const fitted = (lists: Live["lists"], only: Only, tags: string[]) => (lists && lists !== "none" ? fit(lists, only, tags.length > 0) : only);
/** Whether two choices ask the site the same thing. */
const same = (a: Only, b: Only) => JSON.stringify(narrowing(a)) === JSON.stringify(narrowing(b));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useLive = create<Live>((set, get) => ({
  tags: [], label: "", named: false, sort: "created", days: 0,
  only: { ...NONE, ...kept<Partial<Only>>("liveOnly", {}) }, lists: null,
  posts: [], page: -1, more: true, busy: false, problem: "", dry: 0,
  open: null, contents: {}, got: null, progress: null, installed: {},

  async find(change = {}) {
    turn++;
    const s = get(), asked = change.only ?? s.only, only = fitted(s.lists, asked, change.tags ?? s.tags);
    if (change.only || !same(only, asked)) keep("liveOnly", only);
    set({ ...change, only, posts: [], page: -1, more: true, busy: false, problem: "", open: null, dry: 0 });
    await get().next();
  },
  choose(key, value) {
    // A model answers the same question as an aircraft's name did, so it takes that one's place.
    const s = get(), tags = key === "vehicle" && value && s.named ? [] : s.tags, only = fitted(s.lists, { ...s.only, [key]: value }, tags);
    // Aircraft and everything are told apart here, so for that the site is not asked again.
    if (tags === s.tags && same(only, s.only)) { keep("liveOnly", only); set({ only }); }
    else void s.find({ only, tags, ...(tags === s.tags ? {} : { label: "", named: false }) });
  },
  load() {
    const have = get().lists;
    if (have && have !== "none") return Promise.resolve();
    return (loading ??= call<Lists>("live_filters").then(
      (lists) => {
        const s = get(), only = fitted(lists, s.only, s.tags), changed = !same(only, s.only);
        set({ lists, only });
        if (changed) void get().find({ only });
      },
      () => {
        // The screen is then as it was before there were filters, so nothing may go on narrowing it unseen. What was
        // kept stays kept, for when the lists are there again.
        const was = get().only;
        set({ lists: "none", only: { ...NONE, vehicleType: was.vehicleType === "all" ? "all" : "" } });
        if (!same(was, get().only)) void get().find();
      },
    ).finally(() => { loading = null; }));
  },
  async openFor(v) {
    const mine = ++turn;
    // Busy from the start, so that the screen does not begin a search of its own while the lists are on their way.
    set({ tags: [], label: "", named: false, only: NONE, sort: "rating", days: 0, posts: [], page: -1, more: true, busy: true, problem: "", open: null, dry: 0 });
    await get().load();
    if (mine !== turn) return;
    const lists = get().lists;
    // The site writes some tanks with the game's capitals: `uk_challenger_II`.
    const listed = lists && lists !== "none" ? lists.vehicle.find((c) => c.value.toLowerCase() === v.id)?.value : undefined;
    if (listed) {
      const asked = get().find({ only: { ...NONE, vehicle: listed } }), now = turn;
      await asked;
      const s = get();
      // Nothing is filed under the model itself: look for it by its hashtags.
      if (now !== turn || s.problem || s.posts.length || s.more) return;
    }
    await get().find({ only: NONE, tags: tagsFor(v), label: v.short, named: true });
  },
  async next(further) {
    const s = get(), mine = turn;
    if (s.busy || !s.more || (s.dry >= DRY && !further)) return;
    set({ busy: true, problem: "" });
    try {
      // A model goes with its nation and type, which only the lists know: one kept from last time waits for them.
      if (s.only.vehicle && !s.lists) await get().load();
      if (mine !== turn) return;
      const lists = get().lists, filters = query(s.only, lists === "none" ? null : lists), own = s.tags.length > 0 && Object.keys(filters).length > 0;
      const r = await call<{ posts: Post[]; more: boolean }>("live_feed", { tags: s.tags, sort: s.sort, days: s.days, page: s.page + 1, ...filters });
      if (mine !== turn) return;
      // New posts push old ones onto the next page, so some come twice.
      const have = new Set(get().posts.map((p) => p.id)), fresh = r.posts.filter((p) => !have.has(p.id) && (!own || mentions(s.tags, p)));
      set((x) => ({ posts: [...x.posts, ...fresh], page: x.page + 1, more: r.more, busy: false, dry: own && !fresh.length ? (further ? 1 : x.dry + 1) : 0 }));
    } catch (e) { if (mine === turn) set({ busy: false, problem: message(e) }); }
  },
  look(open) {
    // Leaving a post stops its download; nobody is waiting for it any more.
    if (get().progress) void call("live_cancel").catch(() => {});
    set({ open });
    if (!open || get().contents[open.id]) return;
    call<Contents>("live_contents", { link: open.link }).then((c) => set((x) => ({ contents: { ...x.contents, [open.id]: c } })), () => set((x) => ({ contents: { ...x.contents, [open.id]: "none" } })));
  },
  async download() {
    const post = get().open;
    if (!post || get().progress) return;
    set({ progress: { done: 0, of: post.bytes, unpacking: false }, got: null });
    // The 3D view must let go of the last download before its files are replaced.
    useApp.setState({ viewing: null });
    const timer = setInterval(() => void call<NonNullable<Live["progress"]>>("live_progress").then((p) => { if (get().progress) set({ progress: { ...p, of: p.of || post.bytes } }); }).catch(() => {}), 250);
    try { const skins = await call<Skin[]>("live_download", { link: post.link, name: post.file }); if (get().open?.id === post.id) set({ got: { post: post.id, skins } }); }
    catch (e) { if (message(e) !== "Stopped.") useApp.getState().fail(e); }
    finally { clearInterval(timer); set({ progress: null }); }
  },
  async install(ids) {
    const post = get().open;
    if (!post) return;
    try {
      const names = await call<string[]>("live_install", { ids, source: { post: post.id, url: post.url, author: post.author } });
      set((x) => ({ installed: { ...x.installed, [post.id]: names } }));
      useApp.setState({ notice: { text: `${say("liveDone")} ${names.join(", ")}`, bad: false } });
      await useApp.getState().refreshSkins();
    } catch (e) { useApp.getState().fail(e); }
  },
}));

/** Pictures come through the app, so the page itself never talks to the internet. The last few hundred stay in memory. */
const pictures = new Map<string, Promise<string>>();
export function picture(url: string): Promise<string> {
  let p = pictures.get(url);
  if (p) pictures.delete(url);
  else { p = bytes("live_image", { url }).then((b) => URL.createObjectURL(new Blob([b]))); p.catch(() => pictures.delete(url)); }
  pictures.set(url, p);
  if (pictures.size > 260) { const [old, was] = pictures.entries().next().value!; pictures.delete(old); void was.then((u) => URL.revokeObjectURL(u), () => {}); }
  return p;
}
