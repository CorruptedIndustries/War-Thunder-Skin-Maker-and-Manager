/** One visit to the real WT Live, for judging by eye. Asks the site for one search, one file list and one skin. Run it rarely. */
import { openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1600, height: 960 }), look = process.argv[2] ?? "game", id = process.argv[3] ?? "f_16a_block_10";
const st = (fn, arg) => page.evaluate(fn, arg);
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await st(({ look, id }) => { window.app.setState({ look }); const a = window.app.getState(); a.openLive(a.vehicles.find((v) => v.id === id)); }, { look, id });
  await page.waitForFunction(() => document.querySelectorAll(".post .photo img").length >= 6, { timeout: 25000 }); await wait(1200); await shot("r1-feed");
  console.log(await st(() => [...document.querySelectorAll(".post")].slice(0, 12).map((p) => p.innerText.replace(/\s+/g, " ").slice(0, 110)).join("\n")));
  // A small one, to be polite.
  await st(() => { const small = [...document.querySelectorAll(".post")].map((p) => [p, Number(/(\d+) MB/.exec(p.innerText)?.[1] ?? 999)]).filter(([, n]) => n >= 3).sort((a, b) => a[1] - b[1])[0]; small[0].querySelector("button").click(); });
  await page.waitForFunction(() => document.querySelector(".fits, .post-body .note + *"), { timeout: 20000 }); await wait(1500); await shot("r2-post");
  console.log("made for:", await st(() => document.querySelector(".fits")?.textContent));
  await page.click(".hero .primary.big"); await page.waitForFunction(() => window.app.getState().viewing?.base?.live, { timeout: 40000 }); await settled(); await wait(1500); await shot("r3-preview");
  console.log("textures replaced:", await st(() => Object.keys(window.app.getState().viewing.base.files).length));
} catch (e) { console.log("THREW", e.message); await shot("x-real"); }
console.log(problems.slice(0, 6).join("\n") || "no problems"); await browser.close();
