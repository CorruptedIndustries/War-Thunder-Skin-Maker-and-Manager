import { describe, expect, it } from "vitest";
import type { Skin } from "./api.ts";
import { pretty, unscramble, wornBy } from "./wardrobe.ts";

const skin = (id: string, modified: number, ...vehicles: string[]) => ({ id, name: id, modified, vehicles, bytes: 1, signature: id, photo: null, ours: false, blocked: null, source: null }) as Skin;
const skins = [skin("Old/A", 1, "f1"), skin("New/B", 5, "f1", "f2"), skin("C", 3, "f1")];
const worn = (v: string, chosen = {}, picks = {}) => { const w = wornBy(v, skins, chosen, picks); return [w.skin?.id ?? null, w.why]; };

describe("what an aircraft wears", () => {
  it("follows the game", () => { expect(worn("f1", { f1: "old/a" })).toEqual(["Old/A", "game"]); expect(worn("f1", { f1: "" })).toEqual([null, "game"]); });
  it("takes the newest where the game says nothing, or names a skin that is gone", () => { expect(worn("f1")).toEqual(["New/B", "newest"]); expect(worn("f1", { f1: "gone" })).toEqual(["New/B", "newest"]); expect(worn("f3")).toEqual([null, "standard"]); });
  it("keeps what was picked here until the game's choice changes", () => {
    const picks = { f1: { skin: "C", game: "Old/A" } };
    expect(worn("f1", { f1: "Old/A" }, picks)).toEqual(["C", "picked"]);
    expect(worn("f1", { f1: "New/B" }, picks)).toEqual(["New/B", "game"]);
    expect(worn("f1", { f1: "Old/A" }, { f1: { skin: "", game: "Old/A" } })).toEqual([null, "picked"]);
    expect(worn("f1", { f1: "Old/A" }, { f1: { skin: "deleted", game: "Old/A" } })).toEqual(["Old/A", "game"]);
  });
  it("reads folder names as written", () => { expect(pretty("Mig29+Rosmontis_+Improved")).toBe("Mig29 Rosmontis Improved"); expect(pretty("+")).toBe("+"); });
});

describe("names out of a zip", () => {
  it("reads Chinese that was taken for the DOS alphabet", () => expect(unscramble("╚╒▒╛JP_F18D_Late║≤╞┌╨═")).toBe("日本JP_F18D_Late后期型"));
  it("leaves every other name alone", () => { for (const n of ["[Crown][FA-18D]", "阵风-觉", "米格17 碧蓝航线镇海", "a ║ b ♥"]) expect(unscramble(n)).toBe(n); });
});
