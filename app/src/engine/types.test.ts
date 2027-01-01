import { describe, expect, it } from "vitest";
import { upgrade } from "./types.ts";

describe("upgrade", () => {
  it("opens a project saved by the first version without changing how it looks", () => {
    const old = {
      id: "a", title: "t", vehicle: "v", model: "m", base: null, version: 1,
      layers: [
        { id: "1", kind: "coat", name: "", visible: true, opacity: 0.8, color: "#112233", detail: 0.6, sets: ["s"] },
        { id: "2", kind: "paint", name: "", visible: false, opacity: 1, strokes: [{ color: "#fff000", radius: 1, hardness: 1, opacity: 1, erase: false, mirror: false, points: [0, 0, 0, 0, 1, 0], sets: ["s"] }] },
      ],
    };
    const p = upgrade(old as never);
    expect(p.version).toBe(2);
    expect(p.layers[0]).toMatchObject({ style: "solid", colors: ["#112233"], detail: 0.6, opacity: 0.8, blend: "normal", finish: "keep", locked: false });
    expect(p.layers[0]).not.toHaveProperty("color");
    expect(p.layers[1]).toMatchObject({ visible: false, detail: 0, blend: "normal", strokes: [{ spray: 0 }] });
    expect(upgrade(p)).toEqual(p);
  });
});
