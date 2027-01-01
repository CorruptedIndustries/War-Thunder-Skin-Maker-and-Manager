/** Every licence text that has to travel with the built app, in one file: node scripts/licences.mjs <output.txt>. Needs `npm ci` and a finished `cargo fetch`. */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const app = join(dirname(fileURLToPath(import.meta.url)), ".."), out = process.argv[2]; if (!out) throw new Error("usage: licences.mjs <output.txt>");
const wanted = /^(licen[cs]e|copying|notice|unlicense|copyright)/i;
const texts = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && wanted.test(f.name)).map((f) => readFileSync(join(dir, f.name), "utf8").replace(/\r\n/g, "\n").trim()) : []);
const parts = [];
/** For parts that name their licence but do not bring its text. */
const MIT = (who) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
// What is compiled into the program: the normal dependencies for Windows, not the tools that build it.
const meta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--filter-platform", "x86_64-pc-windows-msvc", "--manifest-path", join(app, "src-tauri", "Cargo.toml")], { maxBuffer: 1 << 28 }));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n])), packages = new Map(meta.packages.map((p) => [p.id, p])), seen = new Set(), walk = (id) => { if (seen.has(id)) return; seen.add(id); for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) walk(d.pkg); };
walk(meta.packages.find((p) => p.name === "hangar").id);
for (const id of seen) { const p = packages.get(id); if (p.source) parts.push({ name: `${p.name} ${p.version}`, licence: p.license ?? "see text", from: p.repository ?? `https://crates.io/crates/${p.name}`, by: p.authors.map((a) => a.replace(/\s*<.*?>/, "")).join(", "), texts: texts(dirname(p.manifest_path)) }); }
// What is in the interface.
for (const [path, p] of Object.entries(JSON.parse(readFileSync(join(app, "package-lock.json"), "utf8")).packages)) if (path && !p.dev && !p.optional) { const dir = join(app, path), j = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")); parts.push({ name: `${j.name} ${j.version}`, licence: p.license ?? j.license, from: (typeof j.repository === "string" ? j.repository : j.repository?.url) ?? `https://www.npmjs.com/package/${j.name}`, texts: texts(dir) }); }
const known = (licence, like) => parts.find((p) => p.licence === licence && p.name.startsWith(like) && p.texts.length)?.texts ?? [];
for (const p of parts) if (!p.texts.length) p.texts = p.licence === "MIT" ? [MIT(`the authors of ${p.name.split(" ")[0]}${p.by ? `: ${p.by}` : ""}`)] : p.licence === "MPL-2.0" ? known("MPL-2.0", "cssparser") : p.name.startsWith("alloc-stdlib") ? known("BSD-3-Clause", "alloc-no-stdlib") : [];
parts.sort((a, b) => a.name.localeCompare(b.name));
const same = new Map(); for (const p of parts) for (const t of p.texts) same.set(t, [...(same.get(t) ?? []), p.name]);
const line = "=".repeat(100), bare = parts.filter((p) => !p.texts.length);
writeFileSync(out, `Software by others inside War Thunder Skin Maker and Manager, and its licences.
The source of every part is at the address beside it. Parts under the MPL-2.0 are used unchanged.

${parts.map((p) => `${p.name} | ${p.licence} | ${p.from.replace(/^git\+/, "")}`).join("\n")}

${[...same].map(([t, names]) => `${line}\n${names.join(", ")}\n${line}\n\n${t}\n`).join("\n")}`);
console.log(`${parts.length} parts, ${same.size} different texts; without a text of their own: ${bare.map((p) => `${p.name} (${p.licence})`).join(", ") || "none"}`);
