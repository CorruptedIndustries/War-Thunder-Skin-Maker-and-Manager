import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { Seat } from "./seat.ts";

const near = (a: Vector3, b: [number, number, number]) => [a.x, a.y, a.z].forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));
describe("the pilot's seat", () => {
  it("looks along the nose, and to the right wing when told to look right", () => {
    const s = new Seat(new Vector3(4, 1, 0));
    s.pitch = 0; near(s.forward, [1, 0, 0]);
    s.yaw = 90; near(s.forward, [0, 0, 1]);
  });
  it("follows the hand: pulling the view to the left looks to the right", () => {
    const s = new Seat(new Vector3()), was = s.yaw;
    s.turn(-100, 0, 1000);
    expect(s.yaw).toBeGreaterThan(was);
  });
  it("finds a point again after turning to it", () => {
    const s = new Seat(new Vector3(4, 1, 0)), c = new PerspectiveCamera(), to = new Vector3(4.3, 1.1, 0.4);
    s.look(to); s.apply(c); c.updateMatrixWorld();
    const p = to.clone().project(c);
    expect(Math.hypot(p.x, p.y)).toBeLessThan(1e-6);
  });
  it("keeps the head in the cockpit", () => {
    const s = new Seat(new Vector3());
    for (let i = 0; i < 50; i++) s.shift(500, 300, 600);
    expect(s.at.length()).toBeLessThan(0.281);
    for (let i = 0; i < 50; i++) { s.zoom(-900); s.turn(900, 900, 500); }
    expect(s.fov).toBe(14); expect(s.pitch).toBe(85); expect(s.yaw).toBe(-170);
  });
});
