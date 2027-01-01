/** How aircraft stand, for some whose answer is known: on their wheels, tail down or level, and on jacks when the wheels are in or there are none. */
import { check, finish, openApp } from "./_app.mjs";
const LEVEL = ["f-4ej", "f_16a_block_10", "p-38e", "mig_29n", "f-105d", "a_10a_late", "uh_1b", "ah_64a", "mi_24a"], TAIL = ["bf-109e-3", "b-17e", "p-51d-5", "ju-87b-2", "i-15bis", "he51c1", "po-2", "swordfish_mk1"], AFLOAT = ["pby-5", "sunderland_mk5"];
const { browser, page, problems, wait } = await openApp({ width: 900, height: 600 });
await page.waitForSelector(".row, .slot", { timeout: 20000 });
await page.evaluate(() => window.app.setState({ look: "game", screen: "projects", viewing: null })); await wait(300);
const r = await page.evaluate(async (ids) => {
  const out = {};
  for (const id of ids) {
    const v = window.app.getState().vehicles.find((x) => x.id === id), s = window.stage;
    if (!v) { out[id] = "not found"; continue; }
    s.setWheels(true);
    await s.load({ model: v.model, base: null, layers: [] }, { preview: true });
    const now = () => ({ kind: s.stands.kind, tilt: Math.round((s.stands.tilt * 1800) / Math.PI) / 10, jacks: s.floor.jacks.children.length / 15 });
    const down = now(), tall = window.app.getState().facts.height;
    s.setWheels(false);
    out[id] = { down, up: now(), tall, folded: window.app.getState().facts.height };
  }
  window.stage.setWheels(true);
  return out;
}, [...LEVEL, ...TAIL, ...AFLOAT]);
const say = (id) => JSON.stringify(r[id]);
for (const id of LEVEL) check(`${id} stands level on its own wheels or skids`, r[id]?.down?.kind === "wheels" && Math.abs(r[id].down.tilt) < 4 && r[id].down.jacks === 0, say(id));
for (const id of TAIL) check(`${id} stands with its tail down`, r[id]?.down?.kind === "wheels" && r[id].down.tilt < -5 && r[id].down.tilt > -18 && r[id].down.jacks === 0, say(id));
for (const id of AFLOAT) check(`${id} has no wheels and is held up`, r[id]?.down?.kind !== "wheels" && r[id].down.jacks >= 2, say(id));
for (const id of ["f-4ej", "bf-109e-3", "p-51d-5"]) check(`${id} with its wheels in is held on three jacks, level`, r[id]?.up?.jacks === 3 && r[id].up.tilt === 0, say(id));
check("height is measured from the ground: 5.0 m for an F-4EJ", Math.abs(r["f-4ej"].tall - 5.02) < 0.15, r["f-4ej"].tall.toFixed(2));
finish(problems);
await browser.close();
