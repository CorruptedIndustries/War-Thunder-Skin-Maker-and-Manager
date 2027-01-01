/** Pictures of the War Thunder look, for judging by eye: node scripts/look-game.mjs [width] [height] [vehicle ids…] */
import { api, openApp } from "./_app.mjs";
const [w = 1600, h = 960, ...ids] = process.argv.slice(2);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: Number(w), height: Number(h) });
const st = (fn, arg) => page.evaluate(fn, arg);
try {
  await st((pick) => { localStorage.setItem("hangar.look", "game"); localStorage.setItem("hangar.pick", JSON.stringify(pick)); }, ids[0] ?? "f-4ej");
  await api("editing", { id: null });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(".slot", { timeout: 20000 }); await wait(400); await settled(); await wait(1200);
  await shot("g1-hangar");
  for (const [i, id] of ids.slice(1).entries()) { await st((id) => { const v = window.app.getState().vehicles.find((x) => x.id === id); window.app.setState({ viewing: { key: `v:${id}`, model: v.model, name: v.short, base: null } }); }, id); await wait(300); await settled(); await wait(900); await shot(`g1-${i + 2}-${id}`); }
  if (!ids.length) {
    await page.click(".research"); await wait(700); await shot("g2-tree");
    await st(() => document.querySelector(".slot[data-folder]")?.click()); await wait(300); await shot("g3-folder");
    await page.type(".window .field", "f-16"); await wait(900); await shot("g4-search");
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await page.click("nav button:nth-child(3)"); await page.waitForSelector(".tile"); await page.click(".skin-open"); await wait(800); await settled(); await wait(900); await shot("g5-library");
    await st(() => { const a = window.app.getState(); a.open(a.vehicles.find((v) => v.id === "f-4ej"), null, "Corrupted One"); });
    await page.waitForSelector(".editor"); await wait(200); await settled(); await page.click(".add-button"); await page.click(".add-menu > button:nth-of-type(4)"); await wait(900); await page.keyboard.press("b"); await wait(400); await shot("g6-editor");
  }
} catch (e) { console.log("THREW", e.message); await shot("x-game"); }
console.log(problems.slice(0, 10).join("\n") || "no problems");
await browser.close();
