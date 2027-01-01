/** The light of the War Thunder look in numbers: sun against shade on white paint, the shadow where the sun says, a picture that comes to rest, a scene plugged in and out, and a flat view whose colours are untouched. node scripts/light-check.mjs */
import { check, finish, openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1204, height: 504 });
const st = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await st(() => window.app.setState({ winter: false, look: "game", screen: "projects", viewing: null, lighting: "day" })); await wait(300);
  const r = await st(async () => {
    const s = window.stage, v = window.app.getState().vehicles.find((x) => x.id === "f-4ej"), V = s.camera.position.constructor;
    const white = { id: "w", kind: "coat", name: "w", visible: true, locked: false, opacity: 1, blend: "normal", finish: "matte", detail: 0, sets: [], style: "solid", colors: ["#e0e0e0"], scale: 1, soft: 0, seed: 1, angle: 0 };
    s.pause(true);
    await s.load({ model: v.model, base: null, layers: [] }, { preview: true });
    s.setLayers([{ ...white, sets: s.pieces.filter((p) => p.canvas).map((p) => p.set.key) }]);
    for (let i = 0; i < 400 && s.busy; i++) await new Promise((q) => setTimeout(q, 50));
    const W = 860, H = 360, take = async () => { const b = await createImageBitmap(new Blob([await s.picture(W, H)])), c = new OffscreenCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(b, 0, 0); return g.getImageData(0, 0, W, H).data; };
    // Undo screen and curve, by search: what a surface really shows.
    const curve = (await import("/src/engine/tone.ts")), light = (n) => { const y = n / 255, t = y <= 0.04045 ? y / 12.92 : ((y + 0.055) / 1.055) ** 2.4; let a = 1e-5, b = 6; for (let i = 0; i < 40; i++) { const m = Math.sqrt(a * b); if (curve.bend(m, curve.GAME_CURVE) < t) a = m; else b = m; } return a; };
    const at = (px, p, k = 2) => { const q = p.clone().project(s.camera), x = Math.round(((q.x + 1) / 2) * W), y = Math.round(((1 - q.y) / 2) * H), o = [0, 0, 0]; let n = 0; for (let j = -k; j <= k; j++) for (let i = -k; i <= k; i++) { const m = ((y + j) * W + x + i) * 4; for (let c = 0; c < 3; c++) o[c] += light(px[m + c]); n++; } return o.map((c) => +(c / n).toFixed(3)); };
    s.camera.fov = 26.2; s.camera.position.set(18.4, 1.6, -9.3); s.orbit.target.set(1.5, -0.3, 0); s.camera.lookAt(s.orbit.target); s.camera.updateMatrixWorld();
    const a = await take(), b = await take(); let worst = 0; for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    s.camera.clearViewOffset(); s.camera.aspect = W / H; s.camera.updateProjectionMatrix();
    // Rays find real places: the flank in the shade, the wing in the sun.
    const ray = new s.ray.constructor(); ray.layers.enableAll();
    const meshes = s.pieces.filter((p) => p.visible && p.canvas && p.set.role === "body").map((p) => p.mesh), from = (o, d) => { ray.set(o, d.normalize()); return ray.intersectObjects(meshes, false)[0]?.point; };
    const flank = from(new V(-3, 0.45, -8), new V(0, 0, 1)), wing = from(new V(-0.9, 3, -3.4), new V(0, -1, 0));
    // The fin's tip, pushed along the sun's light onto the ground, and a place well beside the whole shadow.
    const sun = s.sun, ground = s.stands.y, fin = new V(-7.9, 2.3, 0), k = (fin.y - ground) / sun.y, shade = fin.clone().addScaledVector(sun, -k), clear = new V(2, ground, -9);
    const out = { flank: at(a, flank), wing: at(a, wing), shade: at(a, shade.add(new V(0, 0, 0.6)), 1), clear: at(a, clear), worst };
    s.picture(16, 16); s.setLayers([]);
    return out;
  });
  const near = (v, want, by) => v.every((x, i) => Math.abs(x / want[i] - 1) < by), E = (v) => v.map((x) => x / 0.745);
  check("white paint in the sun shows the sun measured in the game", near(E(r.wing), [1.34, 1.25, 1.11], 0.2), JSON.stringify(E(r.wing).map((x) => +x.toFixed(2))));
  check("and in the shade the sky: about an eighth, and bluer", near(E(r.flank), [0.2, 0.21, 0.235], 0.4) && r.flank[2] / r.flank[0] > 1.02 * (r.wing[2] / r.wing[0]), JSON.stringify(E(r.flank).map((x) => +x.toFixed(2))));
  check("the fin's shadow falls where the sun says", r.shade[0] < r.clear[0] * 0.4, `${r.shade} against ${r.clear}`);
  check("two pictures of the same view are the same", r.worst <= 3, r.worst);

  // At rest: all its passes, then nothing more to do.
  await st(() => window.stage.pause(false)); await wait(1500);
  const rest = await st(async () => { const s = window.stage; let n = 0; const take = s.film.take.bind(s.film); s.film.take = (...a) => { n++; take(...a); }; await new Promise((q) => setTimeout(q, 600)); s.film.take = take; return { done: s.done, n }; });
  check("a still picture gets its passes and then costs nothing", rest.done === 16 && rest.n === 0, JSON.stringify(rest));

  // The game's own scene will come in through this door.
  const plug = await st(async () => {
    const s = window.stage, m = s.pieces[0].mesh, Mesh = m.constructor, Std = m.material.constructor, g = new s.floor.group.constructor();
    // Four corners will do for a box.
    const block = (k) => { const G = new m.geometry.constructor(), A = m.geometry.getAttribute("position").constructor; G.setAttribute("position", new A(new Float32Array([-k, -k, -k, k, -k, -k, 0, k, 0, k, -k, -k, k, -k, k, 0, k, 0, k, -k, k, -k, -k, k, 0, k, 0, -k, -k, k, -k, -k, -k, 0, k, 0]), 3)); G.computeVertexNormals(); return G; };
    const box = new Mesh(block(1), new Std({ color: "#ffffff" })), veil = new Mesh(block(0.5), new Std({ color: "#ffffff", transparent: true, opacity: 0.5 }));
    box.position.set(0, 1, -9); box.castShadow = box.receiveShadow = true; g.add(box, veil);
    s.surround(g); const inside = { slabs: s.floor.group.children[0].visible, shown: !!g.parent, share: veil.material.blendDstAlpha !== null, y: +box.getWorldPosition(box.position.clone()).y.toFixed(2), ground: +s.stands.y.toFixed(2) };
    await new Promise((q) => setTimeout(q, 700));
    s.surround(null); return { ...inside, back: s.floor.group.children[0].visible, gone: !g.parent };
  });
  check("a scene can be plugged in and out, standing on the ground", !plug.slabs && plug.shown && plug.share && plug.back && plug.gone && Math.abs(plug.y - plug.ground - 1) < 0.05, JSON.stringify(plug));
  await wait(300); await shot("95-light");

  // The flat view shows the texture's own colours, whatever the curve does.
  await st(() => { const a = window.app.getState(); a.open(a.vehicles.find((v) => v.id === "f-4ej")); }); await page.waitForSelector(".editor"); await wait(300); await settled();
  await st(() => { const s = window.stage; s.setLayers([{ id: "w", kind: "coat", name: "w", visible: true, locked: false, opacity: 1, blend: "normal", finish: "keep", detail: 0, sets: s.unlocked(), style: "solid", colors: ["#8040c0"], scale: 1, soft: 0, seed: 1, angle: 0 }]); s.setMode("flat"); }); await wait(600);
  const flat = await st(async () => {
    const s = window.stage, gl = s.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, seen = new Map(); s.needsDraw = true;
    await new Promise((q) => requestAnimationFrame(() => { const px = new Uint8Array(w * h * 4); s.tick(); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); for (let i = 0; i < px.length; i += 4 * 97) { const k = `${px[i]},${px[i + 1]},${px[i + 2]}`; seen.set(k, (seen.get(k) ?? 0) + 1); } q(); }));
    return [...seen].sort((a, b) => b[1] - a[1]).slice(0, 4);
  });
  check("the flat view shows paint exactly", flat.some(([k]) => k === "128,64,192"), JSON.stringify(flat));
} catch (e) { check(`ran to the end: ${e.message}`, false); await shot("x-light"); }
finish(problems);
await browser.close();
