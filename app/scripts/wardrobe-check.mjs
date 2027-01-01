/** What an aircraft wears is the game's choice, or what was picked here, on every screen. Needs the dev server started with HANGAR_SAVES=research/devdata/saves
 *  and the stand-in game with its test skins. node scripts/wardrobe-check.mjs <house|game> */
import { writeFileSync } from "node:fs";
import { api, check, finish, openApp } from "./_app.mjs";
const look = process.argv[2] ?? "game", SAVE = new URL("../../research/devdata/saves/last/production/global.blk", import.meta.url);
/** The game's settings as it writes them. This is the test's own file, never the player's. */
const game = (o) => writeFileSync(SAVE, `version:i=1\r\ncontent{\r\n  other{\r\n    a:i=1\r\n  }\r\n\r\n  userSkins{\r\n${Object.entries(o).map(([k, v]) => `    ${k}:t="${v}"\r\n`).join("")}  }\r\n}\r\n`);
const CROWN = "[Crown][FA-18D][SFW][A3D]/[Crown][FA-18D][SFW][A3D]", HORNET = "FA18_ACD_USS_Hornet_171225/FA18_ACD_USS_Hornet", VEIBAE = "PhantomVeibae/VeibaeFantoms", start = { "f-4ej": VEIBAE, t2: "", fa_18d_late_malaysia: CROWN };
game(start);
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1600, height: 900 });
const st = (fn, arg) => page.evaluate(fn, arg), shown = async () => { await wait(150); await page.waitForFunction(() => { const a = window.app.getState(), v = a.viewing; return v && a.vehicles.find((x) => x.id === a.pick)?.model === v.model && (v.base?.skin ?? "") === (a.worn(a.pick).skin?.id ?? ""); }, { timeout: 12000 }).catch(() => {}); await settled(); return st(() => window.app.getState().viewing?.base?.skin ?? ""); };
const card = () => st(() => document.querySelector('.skin-card[aria-current="true"]')?.dataset.skin), press = async (s) => { await st((s) => [...document.querySelectorAll(".skin-card")].find((c) => c.dataset.skin === s).click(), s); };
const pick = (id) => st((id) => window.app.getState().choose(id), id), tab = (n) => page.click(`nav button:nth-child(${n})`);
try {
  await st((look) => { for (const k of ["picks", "racked", "sort"]) localStorage.removeItem(`hangar.${k}`); localStorage.setItem("hangar.look", look); localStorage.setItem("hangar.pick", '"f-4ej"'); }, look);
  await api("editing", { id: null }); await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".skin-card"); problems.length = 0;
  check("an aircraft comes in the skin the game has selected", (await shown()) === VEIBAE && (await card()) === VEIBAE, await card());
  check("and says so", await st(() => !!document.querySelector(".from-game") && document.querySelector('.skin-card[aria-current="true"] em')?.textContent === "In game"));
  await pick("t2"); check("standard paint where the game has that", (await shown()) === "" && (await card()) === "");
  await pick("mig_29n"); check("the newest skin where the game was never asked", (await shown()) === "Desktop_check", await card());
  await pick("p-51d-5"); check("an aircraft without skins still has its own paint to show", (await shown()) === "" && (await st(() => document.querySelectorAll(".skin-card").length)) === 1);

  await pick("fa_18d_late_malaysia"); check("the Hornet too", (await shown()) === CROWN); await press(HORNET);
  check("a press on a picture dresses it", (await shown()) === HORNET && (await card()) === HORNET);
  await tab(3); await page.waitForSelector(".tile"); await wait(200);
  check("the library opens on the skin it wears", (await st(() => document.querySelector('.tile[aria-current="true"]')?.dataset.id)) === HORNET && (await shown()) === HORNET);
  const loads = await st(() => window.stage.loaded);
  await st((s) => [...document.querySelectorAll(".tile")].find((e) => e.dataset.id === s).querySelector(".skin-open").click(), "Eighty Six Vladilena F-16"); const netz = await shown();
  await tab(1); await page.waitForSelector(".skin-card");
  check("picked in the library, worn on the aircraft screen", netz === "Eighty Six Vladilena F-16" && (await shown()) === netz && (await card()) === netz && (await st(() => window.stage.loaded)) !== loads, await st(() => `${window.app.getState().pick}: ${document.querySelector('.skin-card[aria-current="true"]')?.dataset.skin}`));
  await pick("fa_18d_late_malaysia"); await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".skin-card");
  check("still on after a restart", (await shown()) === HORNET && (await card()) === HORNET);

  game({ ...start, fa_18d_late_malaysia: "" }); await wait(3100); await st(() => window.dispatchEvent(new Event("focus"))); await page.waitForFunction(() => window.app.getState().chosen.fa_18d_late_malaysia === "", { timeout: 9000 }).catch(() => {});
  check("another choice in the game is followed when you come back", (await shown()) === "" && (await card()) === "");
  await press(CROWN); await shown(); await page.click(".to-game"); check("one press goes back to the game's choice", (await shown()) === "" && (await st(() => !Object.keys(window.app.getState().picks).includes("fa_18d_late_malaysia"))));

  await page.focus("body").catch(() => {}); await st(() => document.activeElement?.blur()); await page.keyboard.press(look === "game" ? "ArrowDown" : "ArrowRight"); const one = await card(); await page.keyboard.press(look === "game" ? "ArrowUp" : "ArrowLeft");
  check("arrow keys walk through the skins", one !== "" && (await card()) === "", one);

  await press(CROWN); await shown(); await st(() => document.querySelector(".battle-button, .sheet-actions .primary").click()); await page.waitForSelector(".editor"); await wait(200); await settled();
  const p = await st(() => { const p = window.app.getState().project; return { skin: p.base?.skin, files: Object.keys(p.base?.files ?? {}).length, title: p.title, vehicle: p.vehicle }; });
  check("painting starts on what it wears", p.skin === CROWN && p.files > 0 && p.vehicle === "fa_18d_late_malaysia" && p.title.endsWith(" 2"), JSON.stringify(p));
  await page.click(".back"); await page.waitForSelector(".skin-card"); check("and leaving that shows it as before", (await shown()) === CROWN);

  await tab(3); await page.waitForSelector(".tile"); const count = () => st(() => [...document.querySelectorAll(".tile")].map((e) => e.dataset.id)), all = await count();
  await page.type(".shelf .field", "phantom"); await wait(300); const found = await count(); await st(() => { const f = document.querySelector(".shelf .field"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, ""); f.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(300);
  check("search finds by aircraft", found.join() === VEIBAE && all.length === 6, `${found} of ${all.length}`);
  const only = async (n) => { await page.click(".shelf .select:nth-of-type(1) .select-button"); await wait(100); await st((n) => document.querySelectorAll(".shelf .select-list button")[n].click(), n); await wait(250); return count(); };
  const used = await only(1), unused = await only(2); await only(0);
  check("in use and not in use add up", used.join() === VEIBAE && used.length + unused.length === all.length, `${used.length} + ${unused.length}`);
  await st(() => [...document.querySelectorAll(".shelf-flags button")].find((b) => b.getAttribute("aria-label") === "Sweden").click()); await wait(250); const japan = await count();
  check("a flag shows that nation's", japan.length > 0 && japan.length < all.length && !japan.includes(VEIBAE), japan.length); await st(() => document.querySelector(".shelf-flags button").click()); await wait(200);
  await st(() => document.querySelectorAll(".tile .box")[0].click()); await wait(100); check("marking counts and can be cleared", await st(() => document.querySelector(".marked").dataset.on === "true" && !document.querySelector(".marked .danger").disabled)); await page.click(".marked .quiet"); await wait(150); check("nothing is marked any more", await st(() => document.querySelector(".marked").dataset.on === "false"));
  await page.waitForFunction(() => [...document.querySelectorAll(".tile .portrait")].every((e) => e.querySelector("img")?.naturalWidth > 100), { timeout: 20000 }); check("every skin has its picture", true);
  await shot(`95-${look}-wardrobe`);
} catch (e) { check(e.message, false); await shot("x-wardrobe"); }
game(start);
finish(problems);
await browser.close();
