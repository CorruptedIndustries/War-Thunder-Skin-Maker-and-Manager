import { Color, DepthTexture, HalfFloatType, LinearFilter, Matrix4, NearestFilter, PerspectiveCamera, Plane, UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderTarget, type Object3D, type Scene, type WebGLRenderer } from "three";
import type { Looks } from "./material.ts";

/** What stands on the land, seen upside down in its puddles: one more picture of the aircraft at half size, from below the ground. The sky in the water comes from the scene's light. */
export class Mirror {
  private target: WebGLRenderTarget | null = null;
  private camera = new PerspectiveCamera();

  constructor(private looks: Looks) {}

  /** `ground` is where the water lies, in the world; `land` is the group that holds the land, so its own places can be looked up. */
  draw(renderer: WebGLRenderer, scene: Scene, eye: PerspectiveCamera, ground: Vector3, up: Vector3, land: Object3D, layers: number[], scale = 0.5) {
    eye.updateMatrixWorld();
    const from = new Vector3().setFromMatrixPosition(eye.matrixWorld), plane = new Plane().setFromNormalAndCoplanarPoint(up, ground), l = this.looks;
    // Below the ground there is nothing to mirror.
    if (plane.distanceToPoint(from) <= 0.01) { l.uMirrorOn.value = 0; return; }
    const size = renderer.getDrawingBufferSize(new Vector2()), w = Math.max(64, Math.round(size.x * scale)), h = Math.max(64, Math.round(size.y * scale));
    if (!this.target || this.target.width !== w || this.target.height !== h) {
      this.dispose();
      this.target = new WebGLRenderTarget(w, h, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthTexture: new DepthTexture(w, h, UnsignedIntType) });
      this.target.depthTexture!.minFilter = this.target.depthTexture!.magFilter = NearestFilter;
      l.uMirror.value = this.target.texture; l.uMirrorDepth.value = this.target.depthTexture;
    }
    const c = this.camera, look = new Vector3(0, 0, -1).applyQuaternion(eye.quaternion.clone().setFromRotationMatrix(eye.matrixWorld)), head = new Vector3(0, 1, 0).applyMatrix4(new Matrix4().extractRotation(eye.matrixWorld));
    c.position.copy(from).addScaledVector(plane.normal, -2 * plane.distanceToPoint(from));
    c.up.copy(head.reflect(plane.normal));
    c.lookAt(c.position.clone().add(look.reflect(plane.normal)));
    c.updateMatrixWorld();
    c.projectionMatrix.copy(eye.projectionMatrix);
    // The way from a place on the land into this picture.
    l.uMirrored.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse).multiply(land.matrixWorld);
    // Cut off what is under the water by tilting the near plane into it (Lengyel, "Oblique View Frustum Depth Projection and Clipping").
    const cut = plane.clone().applyMatrix4(c.matrixWorldInverse), p = c.projectionMatrix.elements, v = new Vector4(cut.normal.x, cut.normal.y, cut.normal.z, cut.constant);
    const q = new Vector4((Math.sign(v.x) + p[8]) / p[0], (Math.sign(v.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14]);
    v.multiplyScalar(2 / v.dot(q));
    p[2] = v.x; p[6] = v.y; p[10] = v.z + 1; p[14] = v.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.layers.disableAll(); for (const n of layers) c.layers.enable(n);

    const was = { target: renderer.getRenderTarget(), auto: renderer.autoClear, color: renderer.getClearColor(new Color()), alpha: renderer.getClearAlpha(), back: scene.background, seen: land.visible, shadows: renderer.shadowMap.needsUpdate };
    land.visible = false; scene.background = null; renderer.shadowMap.needsUpdate = false; renderer.autoClear = true;
    renderer.setClearColor(0, 0); renderer.setRenderTarget(this.target); renderer.clear(); renderer.render(scene, c);
    renderer.setRenderTarget(was.target); renderer.setClearColor(was.color, was.alpha);
    renderer.autoClear = was.auto; scene.background = was.back; land.visible = was.seen; renderer.shadowMap.needsUpdate = was.shadows;
    l.uMirrorOn.value = 1;
  }
  dispose() { this.target?.depthTexture?.dispose(); this.target?.dispose(); this.target = null; this.looks.uMirror.value = this.looks.uMirrorDepth.value = null; this.looks.uMirrorOn.value = 0; }
}
