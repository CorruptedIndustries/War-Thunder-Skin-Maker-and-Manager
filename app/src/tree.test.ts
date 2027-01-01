import { expect, test } from "vitest";
import type { Vehicle } from "./api.ts";
import { layout, matcher, tagsFor } from "./tree.ts";

const v = (id: string, o: Partial<Vehicle> = {}): Vehicle => ({ id, name: id, short: id.toUpperCase().replaceAll("_", "-"), nation: "japan", kind: "aviation", rank: 1, model: id, br: [1, 1, 1], special: "", column: 0, order: 0, group: "", group_name: "", spot: null, after: "", pictured: true, ...o });

test("ranks are as tall as their fullest column, premium columns go last", () => {
  const t = layout([
    v("gift", { special: "event", column: 0, order: 0 }), v("a", { column: 1 }), v("b", { column: 1, order: 1, after: "a" }), v("c", { column: 2, order: 0 }),
    v("d", { column: 1, order: 2, after: "b", rank: 2 }), v("e1", { column: 2, order: 1, rank: 2, group: "E_group", group_name: "E", after: "c" }), v("e2", { column: 2, order: 1, rank: 2, group: "E_group", group_name: "E", after: "c" }),
    v("hidden", { column: 1, order: 9, pictured: false }),
  ]);
  expect([t.research, t.premium, t.rows]).toEqual([2, 1, 3]);
  expect(t.ranks).toEqual([{ rank: 1, top: 0, rows: 2 }, { rank: 2, top: 2, rows: 1 }]);
  const at = (k: string) => { const n = t.nodes.find((x) => x.key === k)!; return [n.column, n.row]; };
  expect([at("a"), at("b"), at("c"), at("d"), at("e_group"), at("gift")]).toEqual([[0, 0], [0, 1], [1, 0], [0, 2], [1, 2], [2, 0]]);
  expect(t.arrows.map((a) => `${a.from.key}>${a.to.key}`)).toEqual(["a>b", "b>d", "c>e_group"]);
});

test("helicopters keep their fixed places", () => {
  const t = layout([v("uh", { spot: [3, 1] }), v("ah", { spot: [4, 2], order: 1, after: "uh" }), v("kid", { spot: [3, 1], rank: 2, order: 2, after: "ah" })]);
  expect(t.nodes.map((n) => [n.key, n.column, n.row])).toEqual([["uh", 0, 0], ["ah", 1, 1], ["kid", 0, 2]]);
  expect(t.arrows.length).toBe(2);
});

test("posts are matched to aircraft by any spelling", () => {
  const fleet = [v("f-4ej", { short: "F-4EJ Phantom II" }), v("su_30sm", { short: "Su-30SM" }), v("f_35a", { short: "F-35A" })], m = matcher(fleet);
  expect(tagsFor(fleet[0])).toEqual(["f_4ej", "f4ej"]);
  const post = (text: string, file = "x.zip", tags: string[] = []) => ({ text, file, tags });
  expect(m(post("", "x.zip", ["f_4ej"])).list.map((x) => x.id)).toEqual(["f-4ej"]);
  expect(m(post("Liberalio for the Su-30SM!")).likely).toBe(true);
  expect(m(post("", "[Liberalio][F35][E4.5].zip"))).toEqual({ list: [], likely: true });
  expect(m(post("T80BVRM", "ussr_t_80bv_rm.zip")).likely).toBe(false);
});
