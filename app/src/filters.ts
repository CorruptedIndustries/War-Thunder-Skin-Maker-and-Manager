/** The site's own filters over WT Live, and which of their choices can stand together. Plain functions, no state. */
import type { Choice, Lists } from "./api.ts";

/** By the site's names for them. Each narrows only those after it. */
export const KEYS = ["vehicleCountry", "vehicleType", "vehicleClass", "vehicle"] as const;
export type Key = (typeof KEYS)[number];
/** What the app has in 3D. */
export const SHOWN = ["aircraft", "helicopter", "tank"];
/** What is chosen; empty is any. The type is two things more: empty is everything the app can show, `all` every vehicle. */
export type Only = Record<Key, string>;
export const NONE: Only = { vehicleCountry: "", vehicleType: "", vehicleClass: "", vehicle: "" };

/** A search by hashtag is not held to aircraft, so with one the unchosen type means every vehicle. */
export const typeShown = (only: Only, tagged: boolean) => only.vehicleType || (tagged ? "all" : "");

function fits(c: Choice, only: Only, tagged: boolean): boolean {
  return KEYS.every((k) => {
    const needs = c.dep?.[k], is = k === "vehicleType" ? typeShown(only, tagged) : only[k];
    if (!needs || is === "all") return true;
    if (is) return needs.includes(is);
    return k !== "vehicleType" || SHOWN.some((t) => needs.includes(t));
  });
}

/** What one filter offers beside the others. */
export const offered = (lists: Lists, only: Only, key: Key, tagged = false) => lists[key].filter((c) => fits(c, only, tagged));

/** What no longer fits the filters before it, or the site no longer lists, is dropped. */
export function fit(lists: Lists, only: Only, tagged = false): Only {
  const out = { ...only };
  for (const k of KEYS) if (out[k] && out[k] !== "all" && !lists[k].some((c) => c.value === out[k] && fits(c, out, tagged))) out[k] = "";
  return out;
}

/** What the site is asked for: only what narrows. */
export const narrowing = (only: Only): Partial<Only> => Object.fromEntries(KEYS.map((k) => [k, only[k]]).filter(([, v]) => v && v !== "all"));

/** What goes to the site. With a model go its nation and type, as the site's own page sends them. */
export function query(only: Only, lists: Lists | null): Partial<Only> {
  const of = only.vehicle ? lists?.vehicle.find((c) => c.value === only.vehicle)?.dep : undefined, sent = narrowing(only);
  return narrowing({ ...NONE, ...sent, vehicleCountry: sent.vehicleCountry ?? of?.vehicleCountry?.[0] ?? "", vehicleType: sent.vehicleType ?? of?.vehicleType?.[0] ?? "" });
}

/** The site does not search hashtags and filter at once: given a filter it drops the hashtags. With both, the app looks
    for them itself, in what the post says and in its file's name, in any spelling. */
export function mentions(tags: string[], post: { text: string; file: string }) {
  const said = fold(`${post.text} ${post.file}`);
  return tags.some((t) => said.includes(fold(t)));
}

/** The site cannot be asked for aircraft and tanks at once, so the app picks them out itself, unless the search
    already says what it is about. */
export const picksShown = (only: Only, tagged: boolean) => !tagged && !only.vehicleType && !only.vehicleClass && !only.vehicle;

/** For searching a long list, in any alphabet. */
export const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "");

export const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
