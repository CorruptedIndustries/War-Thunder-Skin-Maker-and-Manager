import { Vector3, type PerspectiveCamera } from "three";

const rad = Math.PI / 180;
const within = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The pilot's seat: where the eyes are, where they look, and how far the head leans. */
export class Seat {
  /** Degrees to the right and up, from straight ahead. */
  yaw = 0;
  pitch = -9;
  /** Height of the view in degrees; the wheel narrows it, like leaning forwards without moving. */
  fov = 62;
  private lean = new Vector3();
  constructor(readonly eye: Vector3) {}

  get forward() { const y = this.yaw * rad, p = this.pitch * rad; return new Vector3(Math.cos(p) * Math.cos(y), Math.sin(p), Math.cos(p) * Math.sin(y)); }
  get at() { return this.eye.clone().add(this.lean); }

  /** Take hold of the view and pull it, `h` being its height in pixels. */
  turn(dx: number, dy: number, h: number) {
    const k = this.fov / h;
    this.yaw = within(this.yaw - dx * k, -170, 170);
    this.pitch = within(this.pitch + dy * k, -85, 85);
  }
  /** Move the head, as far as the straps allow. */
  shift(dx: number, dy: number, h: number) {
    const f = this.forward, right = new Vector3().crossVectors(f, new Vector3(0, 1, 0)).normalize(), up = new Vector3().crossVectors(right, f), k = (2 * Math.tan((this.fov * rad) / 2) * 0.6) / h;
    this.lean.addScaledVector(right, -dx * k).addScaledVector(up, dy * k).clampLength(0, 0.28);
  }
  zoom(delta: number) { this.fov = within(this.fov * Math.exp(delta / 1400), 14, 92); }
  look(to: Vector3) {
    const d = to.clone().sub(this.at).normalize();
    this.yaw = within(Math.atan2(d.z, d.x) / rad, -170, 170);
    this.pitch = within(Math.asin(within(d.y, -1, 1)) / rad, -85, 85);
  }
  apply(c: PerspectiveCamera) {
    c.up.set(0, 1, 0);
    c.position.copy(this.at);
    c.lookAt(c.position.clone().add(this.forward));
    if (c.fov !== this.fov || c.near !== 0.03) { c.fov = this.fov; c.near = 0.03; c.updateProjectionMatrix(); }
  }
}

/** Directions worth trying for a picture, best first: on the glass beside the right shoulder, then the left, then ahead, then the walls below the glass. */
export const SPOTS: [yaw: number, pitch: number][] = [1, -1].flatMap((side) => [52, 62, 44, 72, 36, 82].flatMap((yaw) => [-2, 5, -9, 12].map((pitch) => [yaw * side, pitch] as [number, number]))).concat([[24, 4], [-24, 4], [14, 10], [-14, 10]], [1, -1].flatMap((side) => [58, 75, 42, 92].flatMap((yaw) => [-24, -34, -45].map((pitch) => [yaw * side, pitch] as [number, number]))));
