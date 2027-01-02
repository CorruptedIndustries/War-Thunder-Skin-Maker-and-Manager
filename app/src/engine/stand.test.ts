import { BufferAttribute, BufferGeometry } from "three";
import { expect, test } from "vitest";
import type { Model, PartSet } from "./model.ts";
import { stance } from "./stand.ts";

/** A part as one triangle whose lowest corner is at `y`. */
const set = (parts: [string, number, boolean?][]): PartSet => {
  const g = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(parts.flatMap(([, y]) => [0, y, 0, 1, y + 1, 0, 0, y + 1, 1])), 3));
  g.setIndex(parts.flatMap((_, i) => [i * 3, i * 3 + 1, i * 3 + 2]));
  return { key: "k", geometry: g, parts: parts.map(([node, , hidden], i) => ({ node, start: i * 3, count: 3, hidden })) } as unknown as PartSet;
};
const tank = (...parts: [string, number, boolean?][]): Model => ({ name: "t", min: [-3, -1, -2], max: [3, 2, 2], gear: false, tank: true, sets: [set(parts)] });

test("a tank stands on its tracks, whatever hangs lower and whatever it does not have", () => {
  expect(stance(tank(["ex_decor_03", -0.8], ["wheel_l_01", 0.1], ["track_l", 0.02], ["track_l_01", -0.3, true]), true)).toMatchObject({ y: expect.closeTo(0.02), tilt: 0, kind: "wheels" });
  expect(stance(tank(["wheel_r_02", 0.05], ["body", -0.4]), true).y).toBeCloseTo(0.05);
  expect(stance(tank(["body", -0.4]), true).y).toBe(-1);
});
