/** Pictures of every screen for judging by eye. */
import { openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: Number(process.argv[2] ?? 1600), height: Number(process.argv[3] ?? 960) });
const st = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.waitForSelector(".row", { timeout: 20000 });
  await settled(); await wait(1600);
  await shot("60-choose");
  await st(() => window.app.getState().open(window.app.getState().vehicles.find((v) => v.id === "mig_29n"), null, "Corrupted One"));
  await page.waitForSelector(".editor"); await wait(200); await settled(); await wait(1200);
  await page.click(".add-button"); await wait(300); await shot("61-add");
  await page.click(".add-menu > button:nth-of-type(4)"); await wait(400);
  await page.click('.styles button:nth-child(6)'); await wait(500);
  await page.click('.finishes button:nth-child(5)'); await wait(500);
  await shot("62-camo");
  await page.click('.finishes button:nth-child(6)');
  await st(() => { const a = window.app.getState(); a.patch(a.selected, { colors: ["#9aa0a8", "#c4c8ce", "#7c828a", "#8b5cf6"], scale: 1.1 }); });
  await page.keyboard.press("b");
  await st(() => window.app.setState((s) => ({ brush: { ...s.brush, color: "#8b5cf6", radius: 0.32, hardness: 0.5, spray: 0.9, mirror: true } })));
  const b = await st(() => { const r = window.stage.host.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(b.x - 200, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + 60, b.y + 60, { steps: 16 }); await page.mouse.up(); await wait(300);
  await shot("63-chrome-spray");
  await st(() => window.stage.view("left")); await wait(300);
  await page.click(".add-button"); await page.click('.shape[aria-label="Hazard band"]'); await wait(700);
  await st(() => { const a = window.app.getState(); a.patch(a.selected, { width: 3.4 }); }); await wait(400);
  await shot("64-shape");
  await page.click(".dock > .segments button:nth-child(2)"); await st(() => window.app.setState({ mode: "split", lighting: "studio" })); await wait(700); await shot("65-parts-split");
  await page.click(".back"); await page.waitForSelector(".cards"); await wait(700); await shot("66-projects");
  await page.click("nav button:nth-child(3)"); await page.waitForSelector(".tile"); await page.click(".tile .skin-open"); await wait(600); await settled(); await wait(1500); await shot("67-library");
} catch (e) { console.log("THREW", e.message); await shot("x-look"); }
console.log(problems.slice(0, 10).join("\n") || "no problems");
await browser.close();
