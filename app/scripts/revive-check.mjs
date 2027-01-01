/** Kill the page's process from outside while a project is open. The app must come back with that project. Needs the desktop-check build. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { check, finish } from "./_app.mjs";

const [exe, game] = process.argv.slice(2);
if (!/hangar-testgame/i.test(game ?? "")) throw new Error("usage: revive-check.mjs <hangar.exe> <stand-in game folder>");
const data = join(tmpdir(), "hangar-desktop-check"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(data, { recursive: true });
writeFileSync(join(data, "settings.json"), JSON.stringify({ game }));
const ps = (q) => JSON.parse(execFileSync("powershell", ["-NoProfile", "-Command", `@(Get-CimInstance Win32_Process -Filter "${q}" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine) | ConvertTo-Json -Compress`], { encoding: "utf8" }).trim() || "[]");
const list = (q) => [ps(q)].flat();
/** Only the build under test: the owner's own copy may be open too. */
const ours = () => list("Name='hangar.exe'").filter((p) => p.ExecutablePath?.toLowerCase().replaceAll("\\", "/") === exe.toLowerCase().replaceAll("\\", "/"));
async function connect() {
  for (let i = 0; i < 60; i++) {
    const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9341", defaultViewport: null }).catch(() => null);
    const p = b && (await b.pages()).find((x) => /tauri/.test(x.url()));
    if (p) return { b, p };
    await wait(300);
  }
  throw new Error("no window");
}
spawn(exe, [], { env: { ...process.env, HANGAR_DATA: data }, stdio: "ignore" });
try {
  const { b, p } = await connect();
  await p.waitForSelector(".row, .slot", { timeout: 20000 });
  await wait(1500);
  await p.click(".hero .primary");
  await p.waitForSelector(".editor");
  await wait(2500);
  await p.$eval(".title", (e) => e.select());
  await p.type(".title", `Revive ${Date.now() % 1e6}`);
  await p.evaluate(() => document.activeElement.blur());
  const title = await p.$eval(".title", (e) => e.value);
  await p.click('.rail button[aria-label="Repaint all of it"]');
  await wait(1800);
  const before = ours(), page = list("Name='msedgewebview2.exe'").filter((x) => before.some((o) => o.ProcessId === x.ParentProcessId) && !/--type=/.test(x.CommandLine));
  check("found the page's own process", before.length === 1 && page.length === 1, `app ${before.map((x) => x.ProcessId)}, page ${page.map((x) => x.ProcessId)}`);
  process.kill(page[0].ProcessId);
  await b.disconnect();
  await wait(1500);
  const again = await connect();
  await again.p.waitForSelector(".editor", { timeout: 20000 });
  await wait(1500);
  check("the same project is open again", (await again.p.$eval(".title", (e) => e.value)) === title, title);
  check("with its layer", (await again.p.$$eval(".layer:not(.ground)", (r) => r.length)) === 1);
  check("in one app, freshly started", ours().length === 1 && ours()[0].ProcessId !== before[0].ProcessId);
  await again.b.disconnect();
} catch (e) { check(`ran to the end: ${e.message}`, false); }
finish([]);
for (const o of ours()) process.kill(o.ProcessId);
