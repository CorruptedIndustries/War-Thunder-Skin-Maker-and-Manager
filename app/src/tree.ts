/** The game's tree of vehicles, and which posts on WT Live belong to which vehicle. Plain functions, no state. */
import type { Vehicle } from "./api.ts";

export const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");

// ---- the tree ------------------------------------------------------------------------------------------------------

/** One vehicle, or a folder of variants that share a place. */
export type Node = { key: string; name: string; items: Vehicle[]; column: number; row: number; after: string };
export type Tree = { research: number; premium: number; rows: number; ranks: { rank: number; top: number; rows: number }[]; nodes: Node[]; arrows: { from: Node; to: Node }[] };

/** The same places as in the game: columns as they are listed, each rank as tall as its fullest column. */
export function layout(all: Vehicle[]): Tree {
  const spots = new Map<string, Vehicle[]>();
  for (const v of all) if (v.pictured) { const k = `${v.column}:${v.order}`; spots.set(k, [...(spots.get(k) ?? []), v]); }
  const list = [...spots.values()].map((items) => {
    const v = items[0];
    return { key: v.group.toLowerCase() || v.id, name: v.group && items.length > 1 ? v.group_name : v.short, items, column: v.spot ? v.spot[0] - 1 : v.column, order: v.order, spot: v.spot, rank: v.rank, after: v.after, special: items.every((i) => i.special) };
  });
  // A column belongs to the premium side when most of it cannot be researched: a few old exceptions sit among them.
  const columns = [...new Set(list.map((n) => n.column))].sort((a, b) => a - b);
  const premium = columns.filter((c) => { const here = list.filter((n) => n.column === c); return here.filter((n) => n.special).length * 2 > here.length; }), research = columns.filter((c) => !premium.includes(c));
  const place = new Map([...research, ...premium].map((c, i) => [c, i]));
  const ranks: Tree["ranks"] = [], nodes: Node[] = [];
  let top = 0;
  for (const rank of [...new Set(list.map((n) => n.rank))].sort((a, b) => a - b)) {
    let rows = 0;
    for (const c of columns) {
      const here = list.filter((n) => n.rank === rank && n.column === c).sort((a, b) => a.order - b.order);
      const taken = new Set<number>();
      for (const n of here) {
        let row = n.spot ? n.spot[1] - 1 : taken.size;
        while (taken.has(row)) row++;
        taken.add(row);
        rows = Math.max(rows, row + 1);
        nodes.push({ key: n.key, name: n.name, items: n.items, column: place.get(c)!, row: top + row, after: n.after });
      }
    }
    ranks.push({ rank, top, rows });
    top += rows;
  }
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  // A vehicle may follow one that sits inside a folder.
  for (const n of nodes) for (const v of n.items) if (!byKey.has(v.id)) byKey.set(v.id, n);
  const arrows = nodes.flatMap((to) => { const from = to.after && byKey.get(to.after); return from && from !== to && from.row < to.row ? [{ from, to }] : []; });
  return { research: research.length, premium: premium.length, rows: top, ranks, nodes, arrows };
}

// ---- WT Live -------------------------------------------------------------------------------------------------------

/** People write the same aircraft as #f_4ej, #f4ej or #f_4; the search takes several and returns posts with any of them. */
export function tagsFor(v: Vehicle): string[] {
  const line = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const id = line(v.id);
  // "F-4EJ Phantom II" is known by its first word. A tank's first word is "Type", "Leopard" or "Object", so it goes by all of its name, and by its id without the nation.
  const name = line(v.kind === "army" ? v.short : v.short.split(" ")[0]), ids = v.kind === "army" ? [id, id.replace(/^[a-z]{2,4}_/, "")] : [id], out = new Set([...ids, name].flatMap((t) => [t, t.replaceAll("_", "")]));
  // One or two characters would match half the site.
  return [...out].filter((t) => t.length > 2 && !/^\d+$/.test(t));
}

/** Which aircraft a post seems to be about, from its tags, words and file name. */
export function matcher(all: Vehicle[]) {
  const names = new Map<string, Vehicle>();
  // Shorter names win ties: "F-16A" before "F-16A Block 10".
  for (const v of [...all].sort((a, b) => b.short.length - a.short.length)) for (const t of tagsFor(v)) { names.set(plain(t), v); }
  const families = new Map<string, Vehicle>();
  for (const [n, v] of names) { const f = /^[a-z]{1,4}\d{1,3}/.exec(n)?.[0]; if (f && f.length > 2 && !names.has(f)) families.set(f, v); }
  const tanks = new Set([...names].filter(([, v]) => v.kind === "army").map(([n]) => n));
  return (post: { tags: string[]; text: string; file: string }) => {
    const words = [...post.tags, ...`${post.file.replace(/\.\w+$/, "")} ${post.text}`.split(/[\s,;:|()[\]{}<>"'“”+&]+/).slice(0, 220)];
    const found = new Map<string, Vehicle>();
    let family = false;
    for (const w of words) for (const part of [w, ...w.split("_").map((_, i, a) => a.slice(i, i + 2).join(""))]) { const p = plain(part), v = names.get(p); if (v) found.set(v.id, v); else if (families.has(p)) family = true; }
    // The names of tanks are often two or three words: "Leopard 2A6", "Tiger II (H)".
    for (let i = 0; i < words.length; i++) for (const n of [2, 3]) { const p = plain(words.slice(i, i + n).join("")); if (tanks.has(p)) found.set(names.get(p)!.id, names.get(p)!); }
    return { list: [...found.values()], likely: found.size > 0 || family };
  };
}
