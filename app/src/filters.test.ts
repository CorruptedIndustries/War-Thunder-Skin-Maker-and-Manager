import { describe, expect, it } from "vitest";
import type { Choice, Lists } from "./api.ts";
import { fit, fold, mentions, narrowing, NONE, offered, picksShown, query, type Key, type Only } from "./filters.ts";

const c = (value: string, dep?: Choice["dep"]): Choice => ({ value, name: value, count: 1, dep });
const v = (id: string, country: string, type: string, ...classes: string[]) => c(id, { vehicleCountry: [country], vehicleType: [type], vehicleClass: classes });
const lists: Lists = {
  vehicleCountry: [c("japan"), c("usa")],
  vehicleType: ["aircraft", "helicopter", "ship", "tank"].map((t) => c(t)),
  vehicleClass: [c("fighter", { vehicleType: ["aircraft"] }), c("jet_fighter", { vehicleType: ["aircraft"] }), c("attack_helicopter", { vehicleType: ["helicopter"] }), c("medium_tank", { vehicleType: ["tank"] }), c("destroyer", { vehicleType: ["ship"] })],
  vehicle: [v("f_2a", "japan", "aircraft", "fighter", "jet_fighter"), v("a6m2", "japan", "aircraft", "fighter"), v("ah_1s", "japan", "helicopter", "attack_helicopter"), v("type_90", "japan", "tank", "medium_tank"), v("f_16a", "usa", "aircraft", "fighter", "jet_fighter")],
};
const only = (o: Partial<Only>): Only => ({ ...NONE, ...o });
const list = (key: Key, o: Partial<Only>, tagged = false) => offered(lists, only(o), key, tagged).map((x) => x.value);

describe("the filters of WT Live", () => {
  it("offers what the app can show until a type is chosen", () => {
    expect(list("vehicleClass", {})).toEqual(["fighter", "jet_fighter", "attack_helicopter", "medium_tank"]);
    expect(list("vehicle", {})).toEqual(["f_2a", "a6m2", "ah_1s", "type_90", "f_16a"]);
    expect(list("vehicle", { vehicleType: "tank" })).toEqual(["type_90"]);
    expect(list("vehicle", { vehicleType: "all" })).toHaveLength(5);
    expect(list("vehicleClass", {}, true)).toHaveLength(5);
  });
  it("narrows the later filters by the earlier ones, never the other way", () => {
    expect(list("vehicle", { vehicleCountry: "japan", vehicleClass: "jet_fighter" })).toEqual(["f_2a"]);
    expect(list("vehicle", { vehicleCountry: "usa", vehicleType: "helicopter" })).toEqual([]);
    expect(list("vehicleCountry", { vehicle: "f_16a" })).toEqual(["japan", "usa"]);
    expect(list("vehicleType", { vehicleClass: "fighter" })).toEqual(["aircraft", "helicopter", "ship", "tank"]);
  });
  it("drops what no longer fits, and keeps what does", () => {
    const f2 = only({ vehicleCountry: "japan", vehicleClass: "jet_fighter", vehicle: "f_2a" });
    expect(fit(lists, f2)).toEqual(f2);
    expect(fit(lists, { ...f2, vehicleCountry: "usa" })).toEqual(only({ vehicleCountry: "usa", vehicleClass: "jet_fighter" }));
    expect(fit(lists, { ...f2, vehicleType: "tank" })).toEqual(only({ vehicleCountry: "japan", vehicleType: "tank" }));
    expect(fit(lists, { ...f2, vehicleClass: "attack_helicopter" })).toEqual(only({ vehicleCountry: "japan", vehicleClass: "attack_helicopter" }));
    expect(fit(lists, only({ vehicleClass: "destroyer" }))).toEqual(NONE);
    expect(fit(lists, only({ vehicleClass: "medium_tank", vehicle: "type_90" }), true).vehicle).toBe("type_90");
  });
  it("forgets what the site no longer lists", () => {
    expect(fit(lists, only({ vehicleCountry: "atlantis", vehicleType: "all", vehicle: "gone" }))).toEqual(only({ vehicleType: "all" }));
  });
  it("asks the site only for what narrows, and picks aircraft itself", () => {
    expect(narrowing(only({ vehicleCountry: "japan", vehicleType: "all" }))).toEqual({ vehicleCountry: "japan" });
    expect(narrowing(NONE)).toEqual({});
    expect([picksShown(NONE, false), picksShown(only({ vehicleCountry: "japan" }), false)]).toEqual([true, true]);
    expect([picksShown(NONE, true), picksShown(only({ vehicleType: "all" }), false), picksShown(only({ vehicleClass: "fighter" }), false), picksShown(only({ vehicle: "f_2a" }), false)]).toEqual([false, false, false, false]);
  });
  it("sends a model with its nation and type", () => {
    expect(query(only({ vehicle: "f_2a" }), lists)).toEqual({ vehicleCountry: "japan", vehicleType: "aircraft", vehicle: "f_2a" });
    expect(query(only({ vehicle: "type_90", vehicleType: "all" }), lists)).toEqual({ vehicleCountry: "japan", vehicleType: "tank", vehicle: "type_90" });
    expect(query(only({ vehicleClass: "fighter" }), lists)).toEqual({ vehicleClass: "fighter" });
    expect(query(only({ vehicle: "f_2a" }), null)).toEqual({ vehicle: "f_2a" });
  });
  it("finds hashtags in what a post says, however they are spelled", () => {
    const post = { text: "Splinter for the MiG-29N\n#camo", file: "Blue_Flanker.zip" };
    expect([["mig_29n"], ["mig29"], ["camo"], ["flanker"], ["f16", "camo"]].map((t) => mentions(t, post))).toEqual([true, true, true, true, true]);
    expect([["su_27"], ["f16"]].map((t) => mentions(t, post))).toEqual([false, false]);
  });
  it("names every type differently in every language", () => {
    const languages = import.meta.glob<Record<string, string>>("./lang/*.json", { eager: true, import: "default" });
    for (const [file, t] of Object.entries(languages)) expect(new Set(["liveAir", "aviation", "helicopters", "liveTanks", "liveShips", "everything"].map((k) => t[k])).size, file).toBe(6);
    expect(Object.keys(languages)).toHaveLength(8);
  });
  it("searches names in any alphabet", () => {
    expect([fold("F/A-18D (Late)"), fold("Ла-5 ФН"), fold("歼-10 A")]).toEqual(["fa18dlate", "ла5фн", "歼10a"]);
  });
});
