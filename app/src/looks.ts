/** Pictures of aircraft in their skins, made once and kept by the app. */
import { useEffect, useRef, useState } from "react";
import { bytes, call, type Replace, type Skin, type Vehicle } from "./api.ts";
import { portrait } from "./engine/portrait.ts";
import { useApp } from "./state.ts";
import { stage } from "./ui/StageHost.tsx";

/** Raise it when the way they are drawn changes. */
const VERSION = 5;
const made = new Map<string, Promise<string | null>>();
const nameOf = (v: Vehicle, skin: Skin | null) => `${skin?.signature ?? "standard"}-${v.id.replace(/[^\w.-]/g, "_")}-${VERSION}`;

type Job = { at: HTMLElement; wanted(): boolean; run(): Promise<void> };
const jobs: Job[] = [];
let working = false;
/** What can be seen comes first, from the top. */
function next() {
  const rank = (j: Job) => { const r = j.at.getBoundingClientRect(), out = r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth; return (out ? 1e7 : 0) + r.top * 10 + r.left / 1000; };
  let best = -1, least = Infinity;
  jobs.forEach((j, i) => { const n = rank(j); if (n < least) { least = n; best = i; } });
  return best < 0 ? undefined : jobs.splice(best, 1)[0];
}
/** One at a time, and never while the large view is loading. */
async function work() {
  if (working) return;
  working = true;
  for (let job = next(); job; job = next()) {
    if (!job.wanted()) continue;
    while (useApp.getState().progress || stage?.busy || document.hidden) await new Promise((r) => setTimeout(r, 200));
    await job.run();
    await new Promise((r) => setTimeout(r, 30));
  }
  working = false;
}

function draw(at: HTMLElement, v: Vehicle, skin: Skin | null, key: string, wanted: () => boolean): Promise<string | null | undefined> {
  return new Promise((done) => {
    jobs.push({ at,
      wanted: () => { const w = wanted(); if (!w) done(undefined); return w; },
      async run() {
        try {
          const map = skin ? await call<Replace[]>("skin_map", { id: skin.id, vehicle: v.id }) : [];
          const picture = await portrait(v.model, v.id, skin && { id: skin.id, map });
          if (!picture) return done(null);
          done(URL.createObjectURL(picture));
          await call("save_look", { key }, new Uint8Array(await picture.arrayBuffer()));
        } catch (e) { console.info("no picture of", v.id, skin?.id, e instanceof Error ? e.message : e); done(null); }
      },
    });
    void work();
  });
}

/** The picture of `v` wearing `skin` (nothing for the standard paint), once the element it is for comes into view. */
export function useLook(v: Vehicle | undefined, skin: Skin | null) {
  const ref = useRef<HTMLElement>(null), [url, setUrl] = useState<string | null>(null), key = v ? nameOf(v, skin) : "";
  useEffect(() => {
    setUrl(null);
    const at = ref.current;
    if (!v || !at) return;
    let on = true;
    const see = async () => {
      let got = made.get(key);
      if (!got) made.set(key, (got = bytes("look", { key }).then((b) => (b.byteLength ? URL.createObjectURL(new Blob([b], { type: "image/webp" })) : null)).catch(() => null)));
      let u = await got;
      if (!u && on) { const d = await draw(at, v, skin, key, () => on); if (d === undefined) return; u = d; made.set(key, Promise.resolve(d)); }
      if (on) setUrl(u);
    };
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); void see(); } }, { rootMargin: "200px" });
    o.observe(at);
    return () => { on = false; o.disconnect(); };
  }, [key]);
  return { ref, url };
}
