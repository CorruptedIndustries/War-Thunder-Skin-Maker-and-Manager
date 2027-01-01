/** The apron in every light and from every side: node scripts/look-weather.mjs [vehicle id] */
import { openApp, SHOTS } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp({ width: 1200, height: 720 });
await page.evaluate((id) => { localStorage.setItem("hangar.pick", JSON.stringify(id)); window.app.setState({ look: "game" }); }, process.argv[2] ?? "f_2a_adtw");
await page.waitForSelector(".slot"); await wait(500); await settled(); await wait(900);
for (const l of ["studio", "day", "dusk"]) { await page.evaluate((lighting) => window.app.setState({ lighting }), l); await wait(700); await shot(`w-${l}`); }
await page.evaluate(() => window.app.setState({ lighting: "studio" }));
for (const v of ["left", "right", "back"]) { await page.evaluate((v) => window.stage.view(v), v); await wait(400); await shot(`w-${v}`); }
console.log(problems.slice(0, 5).join("\n") || "no problems"); await browser.close();
