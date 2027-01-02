/**
 * The built app itself, as a user meets it: starts, reads the game, paints with the mouse, writes a skin.
 * Runs on the stand-in game with its own data folder, and leaves both in place for a look afterwards.
 * Build it with: npx tauri build --no-bundle --features desktop-check
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { check, finish, SHOTS } from "./_app.mjs";

const [exe, game] = process.argv.slice(2);
if (!/hangar-testgame/i.test(game ?? "")) throw new Error("usage: desktop-check.mjs <hangar.exe> <stand-in game folder>");
const data = join(tmpdir(), "hangar-desktop-check"), skin = join(game, "UserSkins", "Desktop_check");
mkdirSync(data, { recursive: true });
writeFileSync(join(data, "settings.json"), JSON.stringify({ game }));
const started = Date.now();
const child = spawn(exe, [], { env: { HANGAR_LEVELS: "C:/Program Files (x86)/Steam/steamapps/common/War Thunder/levels", ...process.env, HANGAR_DATA: data }, stdio: "ignore" });
let ended = false;
child.on("exit", (code, signal) => { if (!ended) console.log(`the app ended by itself: code ${code} ${signal ?? ""}, ${Date.now() - started} ms after start`); });
const problems = [], wait = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
try {
  for (let i = 0; i < 40 && !browser; i++) browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:9341", defaultViewport: null }).catch(() => wait(300));
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    page = (await browser.pages()).find((p) => /tauri/.test(p.url()));
    if (!page) await wait(250);
  }
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  const watch = () => page.evaluate(() => { const g = (window.__gaps = []); let was = performance.now(); const start = was, f = (n) => { if (n - was > 60) g.push([Math.round(was - start), Math.round(n - was), document.querySelector(".stage").dataset.scene]); was = n; requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await page.waitForSelector(".slot", { timeout: 20000 });
  check("the window opens and lists the aircraft", (await page.$$(".slot")).length > 3, `${Date.now() - started} ms from start`);
  await watch();
  const looked = started;
  await page.waitForFunction(() => document.querySelector(".slot-picture")?.style.backgroundImage.includes("blob:") && [...document.querySelectorAll(".nation-bar img")].filter((i) => i.naturalWidth > 0).length === 10, { timeout: 15000 });
  await page.waitForFunction(() => /\d/.test(document.querySelector(".vehicle dl .first dd")?.textContent ?? ""), { timeout: 20000 });
  const seen = Date.now() - looked;
  await page.waitForFunction(() => document.querySelector(".stage").dataset.scene === "whole", { timeout: 30000 });
  check("the game's hangar comes up around the aircraft", true, `aircraft after ${seen} ms, all of it after ${Date.now() - looked} ms`);
  await wait(2500);
  const gaps = await page.evaluate(() => window.__gaps), shown = gaps.filter((g) => g[2] === "whole").reduce((m, g) => Math.max(m, g[1]), 0);
  check("nothing freezes while the hangar appears", shown < 180, `longest wait ${shown} ms; before that ${JSON.stringify(gaps.filter((g) => g[2] !== "whole").sort((a, b) => b[1] - a[1]).slice(0, 5))}`);
  await page.screenshot({ path: `${SHOTS}43-desktop-game-look.png` });
  check("the game look has its pictures and flags", true);
  // Slowly turning, which draws the whole scene every frame.
  await page.click('.view-tools .icon-button:nth-child(2)'); await wait(600);
  const pace = await page.evaluate(() => new Promise((done) => { const t = []; const f = (now) => { t.push(now); if (now - t[0] < 2500) requestAnimationFrame(f); else done(t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b)); }; requestAnimationFrame(f); }));
  await page.screenshot({ path: `${SHOTS}45-desktop-turning.png` });
  await page.click('.view-tools .icon-button:nth-child(2)');
  check("the hangar turns smoothly", pace[Math.floor(pace.length * 0.95)] < 40, `median ${pace[pace.length >> 1].toFixed(1)} ms, 95th percentile ${pace[Math.floor(pace.length * 0.95)].toFixed(1)} ms, ${await page.evaluate(() => `${innerWidth} x ${innerHeight}`)}`);
  const refused = (url) => page.evaluate((url) => window.__TAURI_INTERNALS__.invoke("plugin:opener|open_url", { url }).then(() => "opened", (e) => String(e)), url);
  const no = await refused("https://example.com/");
  check("links may open WT Live's site only", /not allowed to open/i.test(no) && !/permission/i.test(no), no);
  if (process.argv.includes("--live")) {
    await page.click("nav button:nth-child(4)");
    await page.waitForFunction(() => [...document.querySelectorAll(".post .photo img")].filter((i) => i.naturalWidth > 0).length >= 4, { timeout: 25000 });
    await page.screenshot({ path: `${SHOTS}44-desktop-live.png` });
    check("the real WT Live answers the built app", true);
    await page.click("nav button:nth-child(1)"); await wait(500);
  }
  // Typing anywhere opens the search.
  await page.keyboard.press("m"); await page.waitForSelector(".tree-window .field"); await page.evaluate(() => document.querySelector(".tree-window .field").focus()); await page.keyboard.type("ig-29n");
  await page.waitForFunction(() => { const n = document.querySelectorAll(".found-grid .slot").length; return n > 0 && n < 6; });
  await page.click(".found-grid .slot"); await wait(400);
  await page.click(".battle-button");
  await page.waitForSelector(".editor");
  await wait(2500);
  await page.$eval(".title", (e) => e.select());
  await page.type(".title", "Desktop check");
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("b");
  const r = await page.$eval(".stage", (e) => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  await page.mouse.move(r.x - 60, r.y);
  await page.mouse.down();
  await page.mouse.move(r.x + 90, r.y + 40, { steps: 15 });
  await page.mouse.up();
  await wait(400);
  check("a stroke made a layer", (await page.$$eval(".layer:not(.ground)", (rows) => rows.length)) === 1);
  await page.screenshot({ path: `${SHOTS}41-desktop-paint.png` });
  // The cockpit: how long it takes to sit down, and whether the window goes on answering meanwhile.
  await page.keyboard.press("v"); await watch(); const sat = Date.now();
  await page.click(".views .sit"); await page.waitForSelector('.views .sit[aria-pressed="true"]', { timeout: 30000 });
  const took = Date.now() - sat; await wait(900);
  const stuck = (await page.evaluate(() => window.__gaps)).reduce((m, g) => Math.max(m, g[1]), 0);
  check("sitting down in the cockpit takes a moment, not minutes", took < 6000, `${took} ms, longest wait ${stuck} ms`);
  await page.screenshot({ path: `${SHOTS}46-desktop-cockpit.png` });
  await page.click(".views .sit"); await wait(1200);
  await page.click(".bar .primary");
  await page.waitForSelector(".dialog .primary");
  await wait(400);
  await page.screenshot({ path: `${SHOTS}42-desktop-export.png` });
  await page.click(".dialog .primary");
  await page.waitForSelector(".dialog b.mono", { timeout: 40000 });
  const blk = join(skin, "mig_29n.blk"), dds = join(skin, "mig_29n_c.dds");
  check("the skin is on disk, written just now", [blk, dds, join(skin, "preview.png")].every((f) => existsSync(f) && statSync(f).mtimeMs >= started - 2000));
  const d = readFileSync(dds);
  check("the texture is full size with a mip chain", d.readUInt32LE(16) >= 2048 && d.readUInt32LE(28) >= 12, `${d.readUInt32LE(16)} px, ${d.readUInt32LE(28)} levels, ${d.toString("latin1", 84, 88)}`);
  check("the .blk names the game's texture", readFileSync(blk, "utf8").includes('from:t="mig_29n_c*"'));

  // A tank, whose skin has another form and whose name has capitals.
  await page.click(".dialog .primary"); await page.click(".back"); await wait(600); await page.click("nav button:nth-child(1)"); await page.waitForSelector(".slot");
  await page.click(".lineup footer .tab:nth-child(3)"); await wait(400);
  await page.keyboard.press("s"); await page.waitForSelector(".tree-window .field"); await page.evaluate(() => document.querySelector(".tree-window .field").focus()); await page.keyboard.type("tug III G");
  await page.waitForSelector('.found-grid .slot[data-id="germ_stug_iii_ausf_g"]'); await page.click('.found-grid .slot[data-id="germ_stug_iii_ausf_g"]'); await wait(400);
  await page.click(".battle-button"); await page.waitForSelector(".editor"); await wait(3500);
  await page.$eval(".title", (e) => e.select()); await page.type(".title", "Desktop check tank"); await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("b"); await page.mouse.move(r.x - 40, r.y); await page.mouse.down(); await page.mouse.move(r.x + 70, r.y + 20, { steps: 12 }); await page.mouse.up(); await wait(500);
  await page.screenshot({ path: `${SHOTS}47-desktop-tank.png` });
  await page.click(".bar .primary"); await page.waitForSelector(".dialog .primary"); await wait(400); await page.click(".dialog .primary"); await page.waitForSelector(".dialog b.mono", { timeout: 40000 });
  const tank = join(game, "UserSkins", "Desktop_check_tank"), text = readFileSync(join(tank, "germ_stug_III_ausf_G.blk"), "utf8");
  check("a tank's skin has the game's own name and form", readdirSync(tank).includes("germ_stug_III_ausf_G.blk") && /set_tex\{[^}]*from:t="stug_40_ausf_g_\w+_c\*"[^}]*param:t="camo_skin_tex"/.test(text) && text.includes('from:t="ger_camo_dunkelgelb*"'), readdirSync(tank).join(" "));
} catch (e) {
  check(`ran to the end: ${e.message}`, false);
}
finish(problems);
await wait(1200);
console.log(child.exitCode === null ? "the app was still running at the end" : `the app had exited with code ${child.exitCode}`);
ended = true;
await browser?.disconnect();
child.kill();
