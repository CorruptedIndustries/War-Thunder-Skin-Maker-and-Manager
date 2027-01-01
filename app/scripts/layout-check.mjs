/** The smallest window in the longest languages and an ultrawide: nothing cut off, nothing overlapping. node scripts/layout-check.mjs <house|game> [size] */
import { check, finish, openApp } from "./_app.mjs";
const all = [];
const clipped = () => {
  const bad = [];
  for (const e of document.querySelectorAll("button, .field, h1, h2, output, .slider-head span, .caption, .toggle span, .tab, .plate, .slot-name, .battle p, dd, dt, .tree-head span, .counts")) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || s.visibility === "hidden" || e.matches(".panel h2") || e.closest('[data-on="false"], .rows, .layer-list, .part-group, .tree-body, .found-grid, .cards, .post-body, .tree') || (e.closest(".slots") && r.top > e.closest(".slots").getBoundingClientRect().bottom - 8)) continue;
    if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 || r.top < -1) bad.push(`off screen: ${e.textContent.slice(0, 24) || e.getAttribute("aria-label")}`);
    if (e.scrollWidth > e.clientWidth + 1 && !e.matches(".slot") && s.textOverflow !== "ellipsis" && e.tagName !== "INPUT" && s.display !== "inline") bad.push(`cut: ${e.textContent.slice(0, 24)}`);
  }
  const tray = document.querySelector('.tray[data-on="true"]'), T = tray?.getBoundingClientRect();
  for (const e of tray?.querySelectorAll(":scope > *, .slider-head > *, .toggle span") ?? []) {
    const r = e.getBoundingClientRect(), n = e.nextElementSibling?.getBoundingClientRect();
    if (r.right > T.right - 8 || r.left < T.left + 8) bad.push(`spills out of the brush bar: ${e.textContent.slice(0, 20)}`);
    if (n && n.top < r.bottom && n.bottom > r.top && n.left < r.right - 0.5 && n.right > r.left) bad.push(`collides in the brush bar: ${e.textContent.slice(0, 20)}`);
    if (e.scrollWidth > e.clientWidth + 1 && e.matches(".slider-head > *")) bad.push(`shortened in the brush bar: ${e.textContent.slice(0, 20)}`);
  }
  for (const e of document.querySelectorAll(".strip > div")) { const n = e.nextElementSibling?.getBoundingClientRect(), r = Math.max(...[...e.children].map((c) => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect().right; })); if (e.offsetWidth && n && n.top < e.getBoundingClientRect().bottom - 2 && n.bottom > e.getBoundingClientRect().top + 2 && n.width && r > n.left - 2) bad.push(`runs into the next: ${e.textContent}`); }
  const box = (q) => document.querySelector(q)?.getBoundingClientRect(), hit = (a, b) => a && b && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
  for (const [a, b] of [[".tray", ".dock"], [".tray", ".views"], [".tray", ".rail"], [".views", ".dock"], [".rail", ".views"], [".vehicle", ".lineup"], [".rack", ".lineup"], [".rack", ".vehicle"], [".rack", ".battle"], [".wardrobe", ".sheet-foot"], [".sheet-head", ".started"], [".shelf", ".hero"], [".sheet-top", ".view-tools"], [".shelf .line .select:last-of-type", ".shelf .line .icon-button"], [".flags", ".side"], [".side", ".hero"], [".view-tools", ".sheet-head h1"], [".sheet .strip > div:last-child", ".sheet-actions"], [".top .select", ".look"], [".vehicle", ".battle"], [".battle-button", "nav"], [".battle-button", ".top .select"], [".battle-button", ".look"], [".hero .primary.big", "nav"], [".hero .primary.big", ".look"], [".window", ".lineup"], ["nav", ".look"]]) if (hit(box(a), box(b))) bad.push(`${a} over ${b}`);
  return bad;
};
const look = process.argv[2] ?? "house", wanted = process.argv[3];
const sizes = [["small-de", 1000, 640, "de"], ["wide", 3440, 1440, "en"], ["laptop-ru", 1366, 768, "ru"], ["small-fr", 1000, 640, "fr"], ["laptop-pl", 1366, 768, "pl"]].filter((x) => !wanted || x[0] === wanted);
if (!sizes.length) { console.log(`FAIL no size is called ${wanted}`); process.exit(1); }
for (const [name, width, height, lang] of sizes) {
  const { browser, page, problems, settled, shot, wait } = await openApp({ width, height });
  try {
    await page.waitForSelector(".row, .slot", { timeout: 20000 });
    await page.evaluate((s) => window.app.setState(s), { lang, look });
    await page.waitForSelector(look === "game" ? ".slot" : ".row");
    await settled(); await wait(900);
    await shot(`50-${look}-${name}-planes`);
    let bad = await page.evaluate(clipped); check(`${name}: aircraft list`, !bad.length, bad.join("; "));
    if (look === "game") { await page.evaluate(() => window.app.getState().show({ racked: true })); await wait(400); await shot(`55-${look}-${name}-rack`); bad = await page.evaluate(clipped); check(`${name}: the skins beside it`, !bad.length, bad.join("; ")); }
    await page.click("nav button:nth-child(3)"); await page.waitForSelector(".tile"); await page.evaluate(() => { document.querySelector('.tile .box').click(); document.querySelector('.tile .skin-open').click(); }); await wait(400); await settled(); await wait(300); await shot(`56-${look}-${name}-library`); bad = await page.evaluate(clipped); check(`${name}: the library`, !bad.length, bad.join("; ")); await page.click("nav button:nth-child(1)"); await wait(300); await settled();
    const on = () => page.evaluate(() => window.app.getState().viewing?.key), was = await on();
    await page.evaluate((lang) => window.app.setState({ lang }), lang === "en" ? "de" : "en"); await wait(900);
    check(`${name}: another language keeps the aircraft`, (await on()) === was, `${was} ${await on()}`);
    await page.evaluate((lang) => window.app.setState({ lang }), lang); await wait(700);
    if (look === "game") {
      await page.click(".research"); await wait(700); await shot(`52-${look}-${name}-tree`);
      bad = await page.evaluate(clipped); check(`${name}: the tree`, !bad.length, bad.join("; "));
      await page.click(".shut");
    }
    await page.click("nav button:nth-child(4)"); await page.waitForFunction(() => document.querySelectorAll(".post").length > 3, { timeout: 12000 }); await wait(500); await shot(`53-${look}-${name}-live`);
    bad = await page.evaluate(clipped); check(`${name}: WT Live`, !bad.length, bad.join("; "));
    await page.click(".post .card-open"); await page.waitForSelector(".fits, .post-body .note"); await wait(500); await shot(`54-${look}-${name}-post`);
    bad = await page.evaluate(clipped); check(`${name}: one post`, !bad.length, bad.join("; "));
    await page.evaluate(() => window.app.getState().open(window.app.getState().vehicles.find((v) => v.id === "a_10a_late")));
    await page.waitForSelector(".editor"); await wait(200); await settled();
    await page.keyboard.press("b"); await wait(400);
    await shot(`51-${look}-${name}-editor`);
    bad = await page.evaluate(clipped); check(`${name}: editor`, !bad.length, bad.join("; "));
  } catch (e) { check(`${name}: ${e.message}`, false); }
  all.push(...problems);
  await browser.close();
}
finish(all);
