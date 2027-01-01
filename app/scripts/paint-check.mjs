/** Drives the editor the way a person does: real pointer moves on the aircraft, then looks at the pixels. */
import { check, finish, openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp();
const st_ = (fn) => page.evaluate(fn);
const layers = () => page.evaluate(() => window.app.getState().project.layers.map((l) => ({ kind: l.kind, strokes: l.strokes?.length, sets: l.sets, width: l.width })));
/** The screen spot of the aircraft nearest a fraction of the view, and the colour of the texture there. */
const spot = (fx, fy) => page.evaluate(([fx, fy]) => {
  const s = window.stage, w = s.host.clientWidth, h = s.host.clientHeight; const box = s.host.getBoundingClientRect();
  for (let r = 0; r < 200; r += 6) for (let a = 0; a < 6.28; a += 0.5) { const x = fx * w + Math.cos(a) * r, y = fy * h + Math.sin(a) * r, q = s.hit(x, y); if (q?.set.role === "body") return { x: x + box.left, y: y + box.top, uv: q.uv.toArray(), key: q.set.key }; }
  return null;
}, [fx, fy]);
const colorAt = (p) => page.evaluate((p) => { const s = window.stage, c = s.pieces.find((q) => q.set.key === p.key).canvas; return s.painter.colorAt(c, p.uv[0], p.uv[1]); }, p);
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await settled();
  // Typing anywhere opens the search; the aircraft found goes into the hangar, and the big button paints it.
  await page.keyboard.press("f"); await page.waitForSelector(".tree-window .field");
  await st_(() => document.querySelector(".tree-window .field").focus()); await page.keyboard.type("-16a block 10 fighting");
  await page.waitForFunction(() => { const n = document.querySelectorAll(".found-grid .slot").length; return n > 0 && n < 4; });
  await page.click(".found-grid .slot"); await wait(300);
  await page.click(".battle-button");
  await page.waitForSelector(".editor");
  await wait(200);
  await settled();
  await wait(500);
  await shot("2-editor");

  const a = await spot(0.4, 0.45);
  const before = await colorAt(a);
  await page.keyboard.press("b");
  await page.evaluate(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#b3202a", radius: 0.25 } })));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) { await page.mouse.move(a.x + i * 9, a.y + i * 3); await wait(12); }
  await shot("3-stroke-live");
  await page.mouse.up();
  await wait(200);
  const after = await colorAt(a);
  check("a stroke changes the texture under the pointer", after !== before && after === "#b3202a", `${before} -> ${after}`);
  check("it is one stroke on one new layer", JSON.stringify(await layers()).includes('"kind":"paint"') && (await layers())[0].strokes >= 1, JSON.stringify(await layers()).slice(0, 160));

  await page.keyboard.down("Control"); await page.keyboard.press("z"); await page.keyboard.up("Control");
  await wait(200);
  check("undo brings the game's paint back exactly", (await colorAt(a)) === before, await colorAt(a));
  await page.keyboard.down("Control"); await page.keyboard.press("y"); await page.keyboard.up("Control");
  await wait(200);
  check("redo paints it again", (await colorAt(a)) === "#b3202a");

  // An image made here: left half red, right half blue, with a white F so mirroring is visible.
  await page.evaluate(async () => {
    const c = document.createElement("canvas"); c.width = 512; c.height = 320; const g = c.getContext("2d");
    g.fillStyle = "#d02030"; g.fillRect(0, 0, 256, 320); g.fillStyle = "#2050d0"; g.fillRect(256, 0, 256, 320);
    g.fillStyle = "#fff"; g.font = "700 260px Inter"; g.fillText("F1", 90, 255);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const dt = new DataTransfer(); dt.items.add(new File([blob], "test-badge.png", { type: "image/png" }));
    const input = document.querySelector('input[type="file"]'); input.files = dt.files; input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(() => window.app.getState().project.layers.some((l) => l.kind === "decal"), { timeout: 8000 });
  await page.evaluate(() => window.stage.view("left"));
  await wait(700);
  await shot("4-decal");
  const l = (await layers()).at(-1);
  check("an added image becomes a layer", l.kind === "decal", `${l.width.toFixed(2)} m`);
} catch (e) { check(`ran to the end: ${e.message}`, false); await shot("x-paint-failed"); }
finish(problems);
await browser.close();
