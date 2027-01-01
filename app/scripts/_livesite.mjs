/** A stand-in for WT Live on this machine: node scripts/_livesite.mjs <folder with skins>. Used by live-check. HANGAR_LIVE_PORT moves it. */
import { createServer } from "node:http";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { crc32, deflateSync } from "node:zlib";

const PORT = Number(process.env.HANGAR_LIVE_PORT ?? 8518), root = process.argv[2], base = `http://127.0.0.1:${PORT}`;
const files = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? files(p) : [p]; });
/** A plain zip, stored without compression. */
function zip(list) {
  const parts = [], dir = [];
  let at = 0;
  for (const [name, data] of list) {
    const n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), sum = crc32(data);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(sum, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(sum, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); dir.push(c, n); at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(list.length, 8); e.writeUInt16LE(list.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, e]);
}
/** A flat PNG with a stripe, so pictures can be told apart. */
function png(hue) {
  const W = 320, H = 180, raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3, k = (x + y) % 80 < 40 ? 1 : 0.7; raw[o] = (60 + (hue * 83) % 160) * k; raw[o + 1] = (60 + (hue * 47) % 150) * k; raw[o + 2] = (70 + (hue * 29) % 160) * k; }
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), out = Buffer.alloc(b.length + 8); out.writeUInt32BE(d.length, 0); b.copy(out, 4); out.writeUInt32BE(crc32(b), b.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const skin = files(root).map((p) => [relative(root, p).replaceAll("\\", "/"), readFileSync(p)]);
const blk = skin.find(([n]) => n.endsWith(".blk"));
const packs = { air: zip([...skin.map(([n, d]) => [`Air skin/${n}`, d]), ...skin.map(([n, d]) => [`Air skin dark/${n}`, d]), ["Air skin/setup.exe", Buffer.from("no")]]), tank: zip([["Tank skin/ussr_t_80bv.blk", Buffer.from("")], ["Tank skin/a.dds", Buffer.from("x")]]), broken: Buffer.from("not a zip at all, sorry".repeat(9)) };
const id = blk[0].split("/").pop().replace(".blk", ""), kinds = ["air", "tank", "broken"];
/** The vehicles the stand-in's filters know: id, name as the site writes it, nation, type, classes. The Su-27 has no posts filed under it. */
const FLEET = [["mig_29n", "\u2584MiG-29N", "japan", "aircraft", "fighter", "jet_fighter"], ["f_2a", "F-2A", "japan", "aircraft", "fighter", "jet_fighter"], ["a6m2_zero", "A6M2", "japan", "aircraft", "fighter"], ["jp_type_90", "Type 90", "japan", "tank", "medium_tank"],
  ["f_16a_block_10", "F-16A", "usa", "aircraft", "fighter", "jet_fighter"], ["ah_64a", "AH-64A", "usa", "helicopter", "attack_helicopter"], ["us_m1_abrams", "M1\u00a0Abrams", "usa", "tank", "medium_tank"], ["us_destroyer_fletcher", "USS Fletcher", "usa", "ship", "destroyer"],
  ["su_27", "Su-27", "ussr", "aircraft", "fighter", "jet_fighter"], ["ussr_t_80bv", "T-80BV", "ussr", "tank", "medium_tank"], ["germ_leopard_I", "Leopard I", "germany", "tank", "medium_tank"]];
const choice = (value, name, count, dep) => ({ value, name, count, ...(dep ? { dep } : {}) }), list = (placeholder, variants) => ({ placeholder, variants: [{ value: "any", name: "Any" }, ...variants] });
const NATION = { britain: "Great Britain", germany: "Germany", japan: "Japan", south_africa: "South Africa", usa: "USA", ussr: "USSR" };
const CLASSES = [["aircraft", "fighter", "Fighter"], ["aircraft", "jet_fighter", "Jet Fighter"], ["helicopter", "attack_helicopter", "Attack Helicopter"], ["ship", "destroyer", "Destroyer"], ["tank", "medium_tank", "Medium Tank"]];
const FILTERS = {
  vehicleCountry: list("Country", Object.entries(NATION).map(([v, n], i) => choice(v, n, v === "south_africa" ? 0 : 48000 - i * 7300))),
  vehicleType: list("Type", [choice("aircraft", "Aircraft", 90669), choice("helicopter", "Helicopters", 2658), choice("human", "Firearm", 0), choice("ship", "Ships", 6350), choice("tank", "Tanks", 317214)]),
  vehicleClass: list("Class", CLASSES.map(([type, v, n], i) => choice(v, n, 9000 - i * 800, { vehicleType: [type] }))),
  vehicle: list("Vehicle", FLEET.flatMap(([v, n, nation, type, ...classes], i) => [...(FLEET[i - 1]?.[2] === nation ? [] : [{ separator: true, name: NATION[nation], dep: { vehicleCountry: [nation] } }]), choice(v, n, 540 - i * 31, { vehicleCountry: [nation], vehicleType: [type], vehicleClass: classes })])),
};
const head = `<div class="contentFiltering"><div class="filtersHolder"></div></div>\n<script>(function () {\n    const filters = ${JSON.stringify(FILTERS)};\n    const $head = null;\n})();</script>`;
/** Which vehicle each post is filed under. Two are only tagged, not filed, as posts on the site sometimes are. */
const under = (i) => (i % 3 === 1 ? "ussr_t_80bv" : i % 10 === 9 ? "f_16a_block_10" : i % 20 === 6 ? "" : id);
const tagged = (i) => ({ ussr_t_80bv: "t_80bv", "": "su_27" })[under(i)] ?? under(i).replaceAll("-", "_");
const posts = Array.from({ length: 200 }, (_, i) => ({ id: 5000 + i, lang_group: 900 + i, created: 1798000000 - i * 9000, likes: 3000 - i * 13, downloads: 40000 - i * 190, author: { nickname: `Painter ${i}` }, vehicle: under(i),
  description: i % 3 === 1 ? `<p>T-80BV number ${i}<br />\n<a href="#">#t_80bv</a></p>` : `<p>Night flight, number ${i}<br />\nMade for <b>one</b> aircraft &amp;amp; its twin.</p><p><a href="#">#${tagged(i)}</a></p>`,
  images: Array.from({ length: 1 + (i % 4) }, (_, k) => ({ src: `${base}/img/${i * 7 + k}.png`, width: 320, height: 180 })), file: { name: `${kinds[i % 3]}_${i}.zip`, link: `${base}/dl/${kinds[i % 3]}/`, size: packs[kinds[i % 3]].length } }));
export const asked = [];
createServer((q, r) => {
  let body = "";
  q.on("data", (d) => (body += d)).on("end", () => {
    const path = new URL(q.url, base).pathname, send = (code, type, data, more = {}) => { r.writeHead(code, { "content-type": type, "content-length": data.length, ...more }); r.end(data); };
    if (path === "/asked") return send(200, "application/json", Buffer.from(JSON.stringify(asked)));
    asked.push({ path, body, range: q.headers.range ?? "", at: Date.now() });
    if (path === "/api/feed/get_head/") return send(200, "text/html", Buffer.from(head));
    if (path.startsWith("/api/feed")) {
      // Each filter that is sent must fit the vehicle a post is filed under. As on the site, a filter sets the hashtags aside.
      const f = new URLSearchParams(body), fits = (p) => Object.keys(FILTERS).every((k) => !f.get(k) || (k === "vehicle" ? p.vehicle === f.get(k) : FILTERS.vehicle.variants.find((v) => v.value === p.vehicle)?.dep[k].includes(f.get(k)))), tags = f.get("searchString").split(" ").filter(Boolean).map((t) => t.toLowerCase()), page = Number(f.get("page")), key = { created: "created", rating: "likes", downloads: "downloads" }[f.get("sort")];
      const filtered = Object.keys(FILTERS).some((k) => f.get(k));
      const list = posts.filter((p) => fits(p) && (filtered || !tags.length || tags.some((t) => p.description.includes(`>${t}<`)))).sort((a, b) => b[key] - a[key]).slice(page * 25, page * 25 + 25);
      return send(200, "application/json", Buffer.from(JSON.stringify({ status: "OK", data: { list } })));
    }
    if (path.startsWith("/img/")) return send(200, "image/png", png(parseInt(path.slice(5))));
    if (path.startsWith("/dl/")) { r.writeHead(302, { location: `${base}/cdn/${path.split("/")[2]}.zip` }); return r.end(); }
    const data = packs[path.slice(5, -4)];
    if (!data) return send(404, "text/plain", Buffer.from("gone"));
    const m = /bytes=(\d*)-(\d*)/.exec(q.headers.range ?? "");
    if (!m) return send(200, "application/zip", data);
    const a = m[1] ? Number(m[1]) : Math.max(0, data.length - Number(m[2])), b = m[1] ? Math.min(data.length - 1, Number(m[2])) : data.length - 1;
    send(206, "application/zip", data.subarray(a, b + 1), { "content-range": `bytes ${a}-${b}/${data.length}` });
  });
}).listen(PORT, "127.0.0.1", () => console.log(`stand-in site on ${base}, skin for ${id}`));
