/** Shared start for the checks: opens the dev build and collects anything the page complains about. */
import { mkdirSync } from "node:fs";
import { launchBrowser } from "./_browser.mjs";

export const SHOTS = new URL("./shots/", import.meta.url).pathname.replace(/^\/(\w:)/, "$1").replaceAll("%20", " ");
mkdirSync(SHOTS, { recursive: true });

const { HANGAR_PORT = 8517, HANGAR_PAGE = 5197 } = process.env;
/** One request to the dev server, as the page would make it. */
export const api = (name, args = {}) => fetch(`http://127.0.0.1:${HANGAR_PORT}/api/${name}?${encodeURIComponent(JSON.stringify(args))}`, { method: "POST", headers: { origin: `http://localhost:${HANGAR_PAGE}` } });

export async function openApp({ width = 1440, height = 900 } = {}) {
  // Without this the app would carry on with the project the last check left open.
  await api("editing", { id: null });
  const browser = await launchBrowser({ headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  // An error object reaches the test as "JSHandle"; its words are what is needed.
  await page.evaluateOnNewDocument(() => { for (const k of ["error", "warn"]) { const was = console[k]; console[k] = (...a) => was(...a.map((x) => (x instanceof Error ? `${x.message} ${x.stack?.split("\n")[0] ?? ""}` : x))); } });
  const problems = [];
  page.on("pageerror", (e) => problems.push(`error: ${e.message}`));
  page.on("console", (m) => { // Firefox lacks an extension Chromium has; three.js then makes shaders the plain way.
  if (["error", "warn", "warning"].includes(m.type()) && !m.text().includes("KHR_parallel_shader_compile")) problems.push(`${m.type()}: ${m.text()}`); });
  await page.goto(`http://localhost:${HANGAR_PAGE}/`, { waitUntil: "domcontentloaded" });
  const settled = () => page.waitForFunction(() => { const a = window.app?.getState(), v = a?.screen === "editor" ? a.project : a?.viewing; return v && window.stage?.loaded === v.model && !window.stage.dirty.size; }, { timeout: 25000 });
  const shot = (name) => page.screenshot({ path: `${SHOTS}${name}.png` });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  return { browser, page, problems, settled, shot, wait };
}
let failed = 0;
export function check(name, ok, detail = "") { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail !== "" ? `  (${detail})` : ""}`); }
export function finish(problems) { check("page reported no problems", problems.length === 0, problems.slice(0, 6).join(" | ")); console.log(failed ? `${failed} FAILED` : "ALL PASS"); process.exitCode = failed ? 1 : 0; }
