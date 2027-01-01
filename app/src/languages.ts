import en from "./lang/en.json";

/** One file for each language in `lang/`. A new file appears in the menu by itself; what it does not say is said in English. */
export type Key = Exclude<keyof typeof en, "_name" | "_game">;
type Table = Partial<Record<Key, string>> & { _name: string; _game: string };
const tables = Object.fromEntries(Object.entries(import.meta.glob<Table>("./lang/*.json", { eager: true, import: "default" })).map(([path, t]) => [path.replace(/^.*\/|\.json$/g, ""), t]));

export const LANGUAGES = Object.entries(tables).map(([id, t]) => ({ id, name: t._name })).sort((a, b) => Number(b.id === "en") - Number(a.id === "en") || a.name.localeCompare(b.name));
/** What the game calls this language in its own tables, which is where the names of vehicles come from. */
export const gameLanguage = (id: string) => (tables[id] ?? tables.en)._game;

export function firstLanguage(): string {
  const chosen = localStorage.getItem("hangar.lang");
  if (chosen && tables[chosen]) return chosen;
  return navigator.languages.map((l) => l.slice(0, 2).toLowerCase()).find((l) => tables[l]) ?? "en";
}
export const text = (lang: string, k: Key) => tables[lang]?.[k] ?? en[k];
