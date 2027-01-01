import { describe, expect, it } from "vitest";
import { sunOver } from "./sky.ts";
import { bend, GAME_CURVE } from "./tone.ts";

describe("the game's curve", () => {
  it("puts middle grey and white where the level says", () => {
    expect(bend(GAME_CURVE.midIn, GAME_CURVE)).toBeCloseTo(GAME_CURVE.midOut, 6);
    expect(bend(GAME_CURVE.white, GAME_CURVE)).toBeCloseTo(1, 6);
    expect(bend(20, GAME_CURVE)).toBe(1);
  });
  it("only ever rises", () => { for (let x = 0.001, last = 0; x < 5.8; x *= 1.1) { const y = bend(x, GAME_CURVE); expect(y).toBeGreaterThan(last); last = y; } });
});

describe("the sun", () => {
  it("is in the south at noon, as high as the season says", () => {
    const s = sunOver(44.8, 6, 21, 12);
    expect(Math.abs(s.compass - 180)).toBeLessThan(2);
    expect(Math.abs(s.height - 68.6)).toBeLessThan(0.3);
  });
  it("stands over the hangar where the shadows in the game say: 34 to 35 degrees high, 114 degrees right of the nose", () => {
    const s = sunOver(68, 5, 4, 13.75);
    expect(Math.abs(s.height - 34.5)).toBeLessThan(1.5);
    expect(Math.abs(s.compass - 100 - 114)).toBeLessThan(3);
  });
});
