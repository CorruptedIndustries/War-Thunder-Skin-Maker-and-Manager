/** WT Live from browsing to installed, and its filters, against scripts/_livesite.mjs (start it and the dev server with HANGAR_LIVE first).
    HANGAR_LIVE_PORT, HANGAR_PORT and HANGAR_PAGE move the three servers. */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { api, check, finish, openApp, SHOTS } from "./_app.mjs";
const GAME = (await (await api("status")).json()).game ?? "";
// It installs and removes skins: on the stand-in only.
if (!/hangar-testgame/i.test(GAME)) throw new Error(`this check must run on the stand-in, not ${GAME}`);
const SKINS = `${GAME}/UserSkins`, asked = async () => (await fetch(`http://127.0.0.1:${process.env.HANGAR_LIVE_PORT ?? 8518}/asked`)).json(), look = process.argv[2] ?? "game";
const before = new Set(readdirSync(SKINS)), { browser, page, problems, settled, shot, wait } = await openApp({ width: 1600, height: 960 });
const st = (fn, arg) => page.evaluate(fn, arg), text = (q) => st((q) => document.querySelector(q)?.textContent ?? "", q);
// What this screen installed since the check began. Others may be putting skins into the same stand-in game.
const installed = () => readdirSync(SKINS).filter((f) => !before.has(f) && existsSync(`${SKINS}/${f}/wt-live.json`));
const until = (fn, arg, ms = 12000) => page.waitForFunction(fn, { timeout: ms }, arg);
// The filters, in the order they stand: nation 1, type 2, class 3, model 4.
const button = (n) => `.live-filters .pick:nth-child(${n}) .select-button`, says = (n) => text(`${button(n)} span`);
const open = async (n) => { await page.click(button(n)); await page.waitForSelector(".pick-rows"); };
const offers = () => st(() => [...document.querySelectorAll(".pick-rows button")].map((b) => b.dataset.value));
const choose = async (n, value) => { await open(n); await page.click(`.pick-rows [data-value="${value}"]`); };
const feedsAsked = async () => (await asked()).filter((a) => a.path === "/api/feed/get_regular/");
/** Does something that asks the site anew, and waits for the answer to be on the screen. */
const ask = async (act, times = 1) => {
  const was = (await feedsAsked()).length;
  await act();
  for (let i = 0; (await feedsAsked()).length < was + times; i++) { if (i > 80) throw new Error("the site was not asked"); await wait(100); }
  await wait(150); await until(() => !document.querySelector(".live-state .hazard"));
  return new URLSearchParams((await feedsAsked()).at(-1).body);
};
const titles = () => st(() => [...document.querySelectorAll(".post b")].map((b) => b.textContent));
try {
  await page.waitForSelector(".row, .slot", { timeout: 20000 });
  await st((look) => window.app.setState({ look }), look);
  const first = (await asked()).length;
  await page.click("nav button:nth-child(4)");
  await until(() => document.querySelectorAll(".post .photo img").length >= 6);
  await wait(500); await shot(`l1-${look}-feed`);
  // The game has no plain T-80BV, so the app has nothing to show it on.
  check("what the app cannot show is left out at first", await st(() => [...document.querySelectorAll(".post b")].every((b) => !b.textContent.includes("T-80BV"))));
  check("the author is on every card", await st(() => [...document.querySelectorAll(".post footer span")].every((s) => s.textContent.startsWith("Painter"))));
  await page.waitForSelector(".live-filters .pick");
  check("the four filters are there, none set", (await st(() => document.querySelectorAll(".live-filters .pick").length)) === 4 && (await says(2)) === "Aircraft and tanks" && !(await page.$(".clear-filters")), `${await says(1)}, ${await says(2)}`);
  const quiet = (await feedsAsked()).length;
  await choose(2, "all"); await wait(250);
  check("tanks appear when all vehicles are asked for", (await titles()).some((b) => b.includes("T-80BV")));
  await choose(2, ""); await wait(250);
  check("and telling them apart asks the site nothing", (await feedsAsked()).length === quiet && !(await titles()).some((b) => b.includes("T-80BV")));
  const n = await st(() => document.querySelectorAll(".post").length);
  await st(() => document.querySelector(".live-end").scrollIntoView()); await until((n) => document.querySelectorAll(".post").length > n, n);
  check("scrolling brings the next page", true);
  await page.type(".finder .field", "mig-29n"); await wait(300); await shot(`l2-${look}-find`);
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter"); await until(() => document.querySelector(".chip") && document.querySelectorAll(".post").length > 5 && !document.querySelector(".live-state"));
  check("an aircraft can be searched by name", (await text(".chip")).includes("MiG-29N"), await text(".chip"));
  const feeds = (await asked()).slice(first).filter((a) => a.path.startsWith("/api")), gaps = feeds.slice(1).map((f, i) => f.at - feeds[i].at);
  check("never two questions within a second", gaps.every((g) => g >= 990), gaps.join(" "));
  check("the search uses hashtags in every spelling", decodeURIComponent(feeds.at(-1).body).includes("#mig_29n") && feeds.at(-1).body.includes("mig29n"), decodeURIComponent(feeds.at(-1).body).slice(-60));

  await page.click(".post .card-open"); await until(() => document.querySelector(".fits")); await wait(400); await shot(`l3-${look}-post`);
  check("it knows the aircraft before downloading", (await text(".fits")).includes("MiG-29N"), await text(".fits"));
  check("nothing was downloaded for that", (await asked()).slice(first).filter((a) => a.path.startsWith("/cdn")).every((a) => a.range));
  await page.click(".hero .primary.big"); await until(() => window.app.getState().viewing?.base?.live); await settled(); await wait(1500); await shot(`l4-${look}-preview`);
  check("the skin is on the aircraft, not in the game yet", installed().length === 0, installed().join());
  check("both variants are offered", (await st(() => document.querySelectorAll(".variants-list li").length)) === 2);
  await page.click(".variants-list li:nth-child(2) .box"); await wait(200);
  await page.click(".hero .primary.big"); await until(() => document.querySelector(".notice")); await wait(300);
  const fresh = installed();
  check("only the ticked one was installed", fresh.length === 1 && fresh[0] === "Air skin", fresh.join());
  check("programs in the download stay out", !existsSync(`${SKINS}/Air skin/setup.exe`) && existsSync(`${SKINS}/Air skin/wt-live.json`));
  await page.click("nav button:nth-child(3)"); await page.waitForSelector(".tile"); await st(() => [...document.querySelectorAll(".skin-open")].find((b) => b.textContent.includes("Air skin")).click()); await until(() => document.querySelector(".credit"));
  check("the library names its author", (await text(".credit")).includes("Painter"), await text(".credit")); await wait(900); await shot(`l5-${look}-library`);

  await page.click("nav button:nth-child(4)"); await wait(300);
  if (await page.$(".live-one .back")) await page.click(".live-one .back");
  await until(() => document.querySelectorAll(".post").length > 2);
  await st(() => { const a = [...document.querySelectorAll(".post")].find((p) => p.textContent.includes("number 2")); (a ?? document.querySelectorAll(".post")[1]).querySelector("button").click(); });
  await until(() => document.querySelector(".post-body .note, .fits")); await page.click(".hero .primary.big"); await until(() => document.querySelector('.notice[data-bad="true"]'));
  check("a broken download says so", (await text(".notice")).includes("not an archive"), await text(".notice"));

  // ---- the filters of the site -------------------------------------------------------------------------------------
  await page.click(".notice button"); await page.click(".live-one .back"); await page.waitForSelector(".live-filters .pick");
  await ask(() => page.click(".finder .chip"));
  await open(1); await wait(300); await shot(`l6-${look}-nations`);
  check("empty nations and types are not offered", !(await offers()).includes("south_africa") && (await offers()).includes("japan"), (await offers()).join());
  check("nations have their flags and counts", await st(() => [...document.querySelectorAll(".pick-rows button")].slice(1).every((b) => b.querySelector("img")?.naturalWidth > 0 && b.querySelector("small"))));
  await page.keyboard.press("Escape"); await wait(100);
  check("Escape closes a list and stays on its button", !(await page.$(".pick-rows")) && (await st((q) => document.activeElement === document.querySelector(q), button(1))));

  let f = await ask(() => choose(2, "tank"));
  check("tanks are asked of the site and listed", f.get("vehicleType") === "tank" && (await titles()).length > 5 && (await titles()).every((b) => b.includes("T-80BV")), `${f}`);
  check("no aircraft is guessed onto a tank", await st(() => [...document.querySelectorAll(".post footer span")].every((s) => !s.textContent.includes("·"))));
  await open(2); await wait(300); await shot(`l7-${look}-types`); await page.keyboard.press("Escape");
  await open(3); await wait(300); await shot(`l8-${look}-classes`);
  check("the classes are those of the type", (await offers()).join() === ",medium_tank", (await offers()).join()); await page.keyboard.press("Escape");
  await open(4);
  const own = await st(() => ["us_m1_abrams", "germ_leopard_i"].map((id) => window.app.getState().vehicles.find((v) => v.id === id).name));
  check("and so are the models, by the app's names, also where the site writes capitals", (await offers()).every((v) => ["", "jp_type_90", "us_m1_abrams", "ussr_t_80bv", "germ_leopard_I"].includes(v)) && own.every((n, i, a) => a.indexOf(n) === i) && (await st((own) => own.every((n) => [...document.querySelectorAll(".pick-rows button span")].some((b) => b.textContent === n)), own)), `${await offers()}: ${own}`);
  await page.keyboard.press("Escape");
  f = await ask(() => choose(1, "japan"));
  check("two filters go together", f.get("vehicleCountry") === "japan" && f.get("vehicleType") === "tank" && (await text(".live-state")).includes("Nobody"), `${f}`);

  f = await ask(() => page.click(".clear-filters"));
  check("clearing takes them all off", !f.get("vehicleCountry") && !f.get("vehicleType") && (await says(2)) === "Aircraft and tanks" && !(await page.$(".clear-filters")), `${f}`);

  // By keyboard: open the models, search, move, pick.
  await page.focus(button(4)); await page.keyboard.press("ArrowDown"); await page.waitForSelector(".pick-list input");
  check("the search field is ready", await st(() => document.activeElement === document.querySelector(".pick-list input")));
  const all = (await offers()).length;
  check("the app's own names are shown", (await text(".pick-rows")).includes("F-16A Block 10 Fighting Falcon") && (await text(".pick-rows")).includes("MiG-29N (9-12SD)"));
  await page.keyboard.type("f"); await wait(900); await shot(`l9-${look}-models`);
  await page.keyboard.type("-16");
  check("typing narrows the list", (await offers()).join() === "f_16a_block_10" && all > 5, `${all} then ${(await offers()).join()}`);
  f = await ask(() => page.keyboard.press("Enter"));
  check("the model is asked of the site with its nation and type", f.get("vehicle") === "f_16a_block_10" && f.get("vehicleCountry") === "usa" && f.get("vehicleType") === "aircraft" && (await says(4)).startsWith("F-16A") && (await says(1)) === "Nation" && (await titles()).length > 2, `${f}`);
  check("the keyboard is back on the button", await st((q) => document.activeElement === document.querySelector(q), button(4)));
  f = await ask(() => choose(1, "japan"));
  check("a model of another nation is dropped", f.get("vehicleCountry") === "japan" && !f.get("vehicle") && (await says(4)) === "Model", `${f}`);

  // The stand-in, like the site, sets hashtags aside once there is a filter, so the app has to find them itself.
  await ask(() => choose(1, ""));
  await ask(async () => { await page.type(".finder .field", "#f_16a_block_10"); await page.keyboard.press("Enter"); });
  check("a hashtag alone is not held to aircraft", (await says(2)) === "All vehicles", await says(2));
  f = await ask(() => choose(2, "aircraft"));
  await until(() => document.querySelectorAll(".post").length >= 5);
  check("hashtags and filters go together", f.get("searchString").includes("#f_16a_block_10") && f.get("vehicleType") === "aircraft" && (await st(() => [...document.querySelectorAll(".post footer span")].every((s) => s.textContent.includes("F-16A")))), `${f}`);
  await ask(() => page.click(".finder .chip"));
  await ask(() => choose(1, "japan"));
  const dry = (await feedsAsked()).length;
  await page.type(".finder .field", "#nothingatall"); await page.keyboard.press("Enter");
  await page.waitForSelector(".further", { timeout: 15000 }); await wait(2500);
  check("a tag nobody used stops after a few pages", (await feedsAsked()).length === dry + 4, `${(await feedsAsked()).length - dry}`);
  await shot(`l10a-${look}-further`);
  await ask(() => page.click(".further"));
  check("and goes on when asked to", !(await page.$(".further")) && (await text(".live-state")).includes("Nobody"));
  await ask(() => page.click(".finder .chip"));
  await ask(() => choose(2, ""));
  await ask(() => choose(3, "jet_fighter")); await wait(600); await shot(`l10-${look}-filtered`);

  // Narrow window: the filters wrap and the long list stays on the screen.
  await page.setViewport({ width: 1000, height: 700 }); await wait(400); await shot(`l11-${look}-narrow`);
  await open(4); await wait(300); await shot(`l12-${look}-narrow-models`);
  check("at 1000 the list is whole on the screen", await st(() => { const r = document.querySelector(".pick-list").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), await st(() => JSON.stringify(document.querySelector(".pick-list").getBoundingClientRect())));
  check("nothing sticks out sideways", await st(() => [...document.querySelectorAll(".live-bar button, .live-bar input")].every((e) => e.getBoundingClientRect().right <= innerWidth)));
  await page.keyboard.press("Escape"); await page.setViewport({ width: 1600, height: 960 });

  // The last filters are there again after a restart.
  const restart = (await feedsAsked()).length;
  await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".row, .slot", { timeout: 20000 }); await st((look) => window.app.setState({ look }), look);
  await page.click("nav button:nth-child(4)"); await page.waitForSelector(".live-filters .pick");
  await until(() => document.querySelectorAll(".post").length > 2);
  const again = new URLSearchParams((await feedsAsked())[restart].body);
  check("the last filters are remembered", again.get("vehicleCountry") === "japan" && again.get("vehicleClass") === "jet_fighter" && (await says(1)) === "Japan", `${again}`);

  // From an aircraft: its own model, and by hashtags when nothing is filed under it.
  await st(() => { window.app.getState().choose("mig_29n"); window.app.setState({ racked: true }); });
  await page.click("nav button:nth-child(1)"); await page.waitForSelector(".rack .plate");
  const from = (await feedsAsked()).length;
  f = await ask(() => page.click(".rack .plate"));
  check("More on WT Live sets the model", f.get("vehicle") === "mig_29n" && f.get("vehicleCountry") === "japan" && f.get("vehicleType") === "aircraft" && f.get("searchString") === "" && f.get("sort") === "rating" && (await says(4)).startsWith("MiG-29N"), `${f}`);
  check("with one question", (await feedsAsked()).length === from + 1);
  await wait(800); await shot(`l13-${look}-from-aircraft`);
  const anew = (await feedsAsked()).length;
  await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector(".row, .slot", { timeout: 20000 }); await st((look) => window.app.setState({ look }), look);
  await page.click("nav button:nth-child(4)"); await page.waitForSelector(".live-filters .pick");
  await until(() => document.querySelectorAll(".post").length > 2);
  const back = new URLSearchParams((await feedsAsked())[anew].body);
  check("a model kept from last time goes out with its nation and type", back.get("vehicle") === "mig_29n" && back.get("vehicleCountry") === "japan" && back.get("vehicleType") === "aircraft", `${back}`);
  f = await ask(() => st(() => { const a = window.app.getState(); a.openLive(a.vehicles.find((v) => v.id === "su_27")); }), 2);
  check("with nothing under the model it searches the hashtags", new URLSearchParams((await feedsAsked()).at(-2).body).get("vehicle") === "su_27" && !f.get("vehicle") && f.get("searchString").includes("#su_27") && (await titles()).length === 7 && (await text(".chip")).includes("Su-27"), `${f}`);
  f = await ask(() => choose(4, "mig_29n"));
  check("a model takes the place of an aircraft searched by name", f.get("vehicle") === "mig_29n" && f.get("searchString") === "" && !(await page.$(".finder .chip")), `${f}`);
  const gapped = (await asked()).slice(first).filter((a) => a.path.startsWith("/api"));
  check("still never two questions within a second", gapped.slice(1).every((a, i) => a.at - gapped[i].at >= 990));

  // A site that gives no lists: the screen is as it was before, and nothing filters unseen.
  await st(() => localStorage.setItem("hangar.liveOnly", JSON.stringify({ vehicleCountry: "japan" })));
  const other = await browser.newPage();
  await other.setViewport({ width: 1600, height: 960 });
  await other.setRequestInterception(true);
  other.on("request", (q) => void (q.url().includes("/api/live_filters") ? q.respond({ status: 400, headers: { "access-control-allow-origin": `http://localhost:${process.env.HANGAR_PAGE ?? 5197}` }, contentType: "text/plain", body: "WT Live: its filters could not be read." }) : q.continue()));
  await other.goto(page.url(), { waitUntil: "domcontentloaded" });
  await other.waitForSelector(".row, .slot", { timeout: 20000 });
  await other.click("nav button:nth-child(4)");
  await other.waitForFunction(() => document.querySelector(".live-bar .segments:last-child [aria-checked]") && document.querySelectorAll(".post").length > 5 && !document.querySelector(".live-state .hazard"), { timeout: 12000 });
  await wait(1500); await other.screenshot({ path: `${SHOTS}l14-${look}-no-filters.png` });
  const without = new URLSearchParams((await feedsAsked()).at(-1).body);
  check("without lists there are no filters, and none is applied", !(await other.$(".live-filters")) && !without.get("vehicleCountry") && !(await other.$(".live-state p")), `${without}`);
  await other.evaluate(() => localStorage.removeItem("hangar.liveOnly"));
  await other.close();
  problems.splice(0, problems.length, ...problems.filter((p) => !p.includes("not an archive")));
} catch (e) { check(`threw: ${e.message}`, false); await shot("x-live"); }
// Only what this check installed itself.
if (!before.has("Air skin") && existsSync(`${SKINS}/Air skin/wt-live.json`)) rmSync(`${SKINS}/Air skin`, { recursive: true });
await api("editing", { id: null });
finish(problems);
await browser.close();
