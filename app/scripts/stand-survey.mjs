/** How every aircraft of the install stands with its wheels out: node --experimental-strip-types scripts/stand-survey.mjs [part] [of]
 *  Needs the dev server. Read the list: an aircraft that cannot stand should be one without wheels. */
import { readModel } from "../src/engine/model.ts";
import { stance } from "../src/engine/stand.ts";
import { api } from "./_app.mjs";
const [part = 0, of = 1] = process.argv.slice(2).map(Number);
const all = await (await api("vehicles", { language: "English" })).json(), models = [...new Map(all.map((v) => [v.model, v])).values()].filter((_, i) => i % of === part && (!process.argv[4] || new RegExp(process.argv[4]).test(v.model)));
const out = { wheels: [], axle: [], none: [] }, end = Date.now() + 55000;
let n = 0;
for (const v of models) {
  if (Date.now() > end) break;
  const r = await api("mesh", { model: v.model });
  if (!r.ok) { console.log(v.id, await r.text()); continue; }
  const m = readModel(await r.arrayBuffer()), s = stance(m, true);
  n++;
  out[s.kind].push(`${v.id}${s.kind === "wheels" ? ` ${((s.tilt * 180) / Math.PI).toFixed(1)}` : m.gear ? "" : " (no gear)"}`);
}
const steep = out.wheels.map((x) => x.split(" ")).filter(([, t]) => Math.abs(t) > 6);
console.log(`part ${part}: ${n} of ${models.length} read; on wheels ${out.wheels.length} (tail down ${steep.filter(([, t]) => t < 0).length}, nose down ${steep.filter(([, t]) => t > 0).map((x) => x.join(" ")).join(", ") || 0}); one axle: ${out.axle.join(", ") || "-"}; cannot stand: ${out.none.join(", ") || "-"}`);
