import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Vehicle } from "../api.ts";
import { CELL, isTank, KINDS, pictureOf, rating, ROMAN, useFlags, useNations, useSheet, type Sheet } from "../fleet.ts";
import { useText } from "../i18n.ts";
import { keep, kept, useApp } from "../state.ts";
import { layout, plain, type Node } from "../tree.ts";
import { Icon, Palette } from "./icons.tsx";
import { Rack, stepSkin, useShown, useWorn } from "./Skins.tsx";
import { ViewTools } from "./View.tsx";

/** Choosing an aircraft the way the game does it: it stands on the apron, a line-up below, and the whole tree one press away. */

type Slots = Record<string, string[]>;

export function Slot({ v, name, br, sheet, id, on, folder, skins, onClick, onOpen }: { v: Vehicle; name?: string; br?: string; sheet: Sheet | null; id?: string; on?: boolean; folder?: boolean; skins?: number; onClick(): void; onOpen?(): void }) {
  return (
    <button type="button" className="slot" data-id={v.id} data-special={v.special || undefined} data-folder={folder || undefined} aria-current={on || undefined} aria-label={`${name ?? v.name}, ${br ?? rating(v.br[1])}`} onClick={onClick} onDoubleClick={onOpen}>
      <i className="slot-picture" style={{ width: CELL[0], height: CELL[1], ...pictureOf(sheet, id ?? v.id) }} />
      <span className="slot-name">{name ?? v.short}</span>
      <span className="slot-rating">{!!skins && <em><Icon name="brush" size={11} />{skins}</em>}{br ?? rating(v.br[1])}</span>
    </button>
  );
}

const range = (n: Node) => { const b = n.items.map((v) => v.br[1]), lo = Math.min(...b), hi = Math.max(...b); return lo === hi ? rating(lo) : `${rating(lo)}–${rating(hi)}`; };
const GUTTER = 84, ROW = 82, CARD = [164, 56] as const;

function Tree({ list, sheet, pick, counts, choose }: { list: Vehicle[]; sheet: Sheet | null; pick: Vehicle | null; counts: Map<string, number>; choose(v: Vehicle): void }) {
  const t = useText(), box = useRef<HTMLDivElement>(null), tree = useMemo(() => layout(list), [list]);
  const [wide, setWide] = useState(1000), [folder, setFolder] = useState("");
  useLayoutEffect(() => { const o = new ResizeObserver(() => setWide(box.current?.clientWidth ?? 1000)); o.observe(box.current!); return () => o.disconnect(); }, []);
  useEffect(() => { setFolder(""); box.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center", inline: "nearest" }); }, [tree]);
  const columns = tree.research + tree.premium, step = Math.max(CARD[0] + 14, Math.min(230, (wide - GUTTER - 12) / Math.max(1, columns)));
  const x = (n: Node) => GUTTER + n.column * step + (step - CARD[0]) / 2, y = (n: Node) => n.row * ROW + (ROW - CARD[1]) / 2;
  const split = GUTTER + tree.research * step;
  return (
    <div className="tree" ref={box} onClick={() => setFolder("")}>
      <div className="tree-head" style={{ width: Math.max(wide, GUTTER + columns * step) }}>
        <span style={{ left: 0, width: split }}>{t("researchable")}</span>{tree.premium > 0 && <span style={{ left: split, right: 0 }}>{t("premium")}</span>}
      </div>
      <div className="tree-body" style={{ height: tree.rows * ROW, width: Math.max(wide, GUTTER + columns * step) }}>
        {tree.ranks.map((r) => <div key={r.rank} className="tree-rank" style={{ top: r.top * ROW, height: r.rows * ROW }}><span>{t("rank")} {ROMAN[r.rank]}</span></div>)}
        {tree.premium > 0 && tree.research > 0 && <i className="tree-split" style={{ left: split }} />}
        <svg className="tree-lines" width="100%" height="100%" aria-hidden="true">
          {tree.arrows.map(({ from, to }) => {
            const [ax, ay, bx, by] = [x(from) + CARD[0] / 2, y(from) + CARD[1], x(to) + CARD[0] / 2, y(to)], bend = by - (ROW - CARD[1]) / 2;
            return <g key={`${from.key}${to.key}`}><path d={ax === bx ? `M${ax} ${ay + 5}V${by - 9}` : `M${ax} ${ay + 5}V${bend}H${bx}V${by - 9}`} /><path className="tip" d={`M${bx - 7} ${by - 11}h14l-7 8z`} /></g>;
          })}
        </svg>
        {tree.nodes.map((n) => {
          const many = n.items.length > 1, on = n.items.some((v) => v === pick), sum = n.items.reduce((s, v) => s + (counts.get(v.id) ?? 0), 0);
          return (
            <div key={n.key} className="tree-node" data-open={folder === n.key} style={{ left: x(n), top: y(n) }} onClick={(e) => e.stopPropagation()}>
              {many
                ? <Slot v={n.items[0]} id={n.items[0].group} name={n.name} br={range(n)} sheet={sheet} on={on} folder skins={sum} onClick={() => setFolder(folder === n.key ? "" : n.key)} />
                : <Slot v={n.items[0]} sheet={sheet} on={on} skins={sum} onClick={() => choose(n.items[0])} onOpen={() => void useApp.getState().paint(n.items[0])} />}
              {folder === n.key && <div className="folder">{n.items.map((v) => <Slot key={v.id} v={v} sheet={sheet} on={v === pick} skins={counts.get(v.id)} onClick={() => choose(v)} onOpen={() => void useApp.getState().paint(v)} />)}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Facts({ v }: { v: Vehicle }) {
  const t = useText(), flags = useFlags(), f = useApp((s) => s.facts), loading = useApp((s) => !!s.progress), size = useApp((s) => Math.max(0, ...s.parts.filter((p) => p.role === "body").map((p) => p.size)));
  const [open, setOpen] = useState(() => kept("card", true)), star = useApp((s) => s.favourites.includes(v.id)), favour = useApp((s) => s.favour);
  const m = (n?: number) => (n && !loading ? `${n.toFixed(1)} m` : "–");
  const rows: [string, string][] = [[t("length"), m(f?.length)], [t(f?.tank ? "width" : "span"), m(f?.span)], [t("height"), m(f?.height)], [t("texture"), size && !loading ? `${size} px` : "–"]];
  return (
    <aside className="vehicle" data-open={open}>
      <h1><button type="button" className="fold" aria-expanded={open} aria-label={v.name} onClick={() => { keep("card", !open); setOpen(!open); }}><Icon name="chevron" size={16} /></button><span>{v.name}</span><button type="button" className="fold" aria-label={t("favourite")} aria-pressed={star} onClick={() => favour(v.id)}><Icon name={star ? "starOn" : "star"} size={16} /></button></h1>
      {open && <>
        <p className="vehicle-rank">{flags[v.nation] && <img src={flags[v.nation]} alt="" />}<span>{t("rank")}: <b>{ROMAN[v.rank]}</b></span><span>{t("rating")}: <b>{rating(v.br[1])}</b></span></p>
        <dl>
          <div><dt>{t("arcade")}</dt><dd>{rating(v.br[0])}</dd></div><div><dt>{t("simulator")}</dt><dd>{rating(v.br[2])}</dd></div>
          {rows.map(([k, x], i) => <div key={k} className={i === 0 ? "first" : undefined}><dt>{k}</dt><dd>{x}</dd></div>)}
        </dl>
      </>}
    </aside>
  );
}

export function HangarScreen() {
  const t = useText(), all = useApp((s) => s.vehicles), skins = useApp((s) => s.skins), NATIONS = useNations(), flags = useFlags(), favourites = useApp((s) => s.favourites);
  const byId = useMemo(() => new Map(all.map((v) => [v.id, v])), [all]);
  // Kept by id: another language brings a new list with new names.
  const pick = byId.get(useApp((s) => s.pick)) ?? null, setPick = (v: Vehicle) => useApp.getState().choose(v.id), worn = useWorn(pick?.id);
  useShown(pick, worn.skin);
  const [nation, setNation] = useState(() => pick?.nation ?? localStorage.getItem("hangar.nation") ?? "usa"), [kind, setKind] = useState(() => pick?.kind ?? "aviation");
  const [tree, setTree] = useState(false), [query, setQuery] = useState(""), [slots, setSlots] = useState<Slots>(() => kept("slots", {}));
  const list = useMemo(() => all.filter((v) => v.nation === nation && v.kind === kind), [all, nation, kind]), sheet = useSheet(list);
  const q = plain(useDeferredValue(query)), found = useMemo(() => (q ? all.filter((v) => plain(v.name + v.short + v.id).includes(q)).slice(0, 96) : []), [all, q]), foundSheet = useSheet(found);
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const s of skins ?? []) for (const v of s.vehicles) m.set(v, (m.get(v) ?? 0) + 1); return m; }, [skins]);
  const search = useRef<HTMLInputElement>(null);

  // A line-up that is never empty: until one is chosen, the best aircraft of every column.
  const line = `${nation}:${kind}`;
  const lineup = useMemo(() => {
    const own = [...favourites, ...(slots[line] ?? [])].map((id) => byId.get(id)).filter((v) => !!v && v.nation === nation && v.kind === kind) as Vehicle[], best = new Map<number, Node>(), tree = layout(list);
    for (const n of tree.nodes) if (n.column < tree.research && (best.get(n.column)?.row ?? -1) < n.row) best.set(n.column, n);
    const top = [...best.values()].map((n) => n.items.at(-1)!).sort((a, b) => b.rank - a.rank || b.br[1] - a.br[1]);
    // Where somebody left off last time comes first.
    return [...new Set([...own, ...(pick?.nation === nation && pick.kind === kind && !own.includes(pick) && !top.includes(pick) ? [pick] : []), ...top])].slice(0, 12);
  }, [slots, line, list, byId, favourites]);

  useEffect(() => { if (lineup.length && (!pick || pick.nation !== nation || pick.kind !== kind)) setPick(lineup[0]); }, [lineup]);

  const go = (n: string, k: string) => { setNation(n); setKind(k); setQuery(""); localStorage.setItem("hangar.nation", n); };
  const choose = (v: Vehicle) => {
    const key = `${v.nation}:${v.kind}`, was = slots[key] ?? [];
    if (!lineup.includes(v)) { const next = { ...slots, [key]: [v.id, ...was.filter((id) => id !== v.id)].slice(0, 12) }; setSlots(next); keep("slots", next); }
    setNation(v.nation); setKind(v.kind); setPick(v); setTree(false); setQuery("");
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && tree) { e.preventDefault(); if (query) setQuery(""); else setTree(false); }
      const typing = e.target instanceof HTMLInputElement;
      if (!typing && (e.key === "ArrowLeft" || e.key === "ArrowRight") && pick && !tree) { const i = lineup.indexOf(pick), next = lineup[i + (e.key === "ArrowRight" ? 1 : -1)]; if (next) setPick(next); }
      if (!typing && (e.key === "ArrowUp" || e.key === "ArrowDown") && pick && !tree) { e.preventDefault(); stepSkin(pick, e.key === "ArrowDown" ? 1 : -1); }
      if (!typing && e.key === "Enter" && pick && !tree && !(e.target instanceof HTMLButtonElement)) void useApp.getState().paint(pick);
      if (!typing && e.key.toLowerCase() === "f" && e.shiftKey && pick) { useApp.getState().favour(pick.id); return; }
      // Typing anywhere starts a search, as there is nothing else here to type into.
      if (!typing && e.key.length === 1 && /[\p{L}\p{N}]/u.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) { setTree(true); requestAnimationFrame(() => search.current?.focus()); if (search.current) return; e.preventDefault(); setQuery(e.key); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [tree, query, pick, lineup]);

  const kinds = KINDS.map(([k, word]) => [k, t(word)] as const);
  return (
    <main className="browse hangar">
      {pick && <div className="battle"><button type="button" className="battle-button" onClick={() => void useApp.getState().paint(pick)}><Palette />{t("paintIt")}</button><p>{pick.short} ({t("br")} {rating(pick.br[1])})</p></div>}
      {pick && !tree && <Facts v={pick} />}
      {pick && !tree && <Rack v={pick} />}
      {tree && (
        <section className="window tree-window" aria-label={t("allAircraft")}>
          <header>
            <div role="tablist">{kinds.map(([k, label]) => <button key={k} type="button" role="tab" className="tab" aria-selected={!q && kind === k} onClick={() => go(nation, k)}>{label}</button>)}</div>
            <input ref={search} className="field" type="search" placeholder={t("search")} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && found[0]) choose(found[0]); }} />
            <button type="button" className="shut" aria-label={t("close")} onClick={() => setTree(false)}><Icon name="close" size={16} /></button>
          </header>
          {q ? <div className="found-grid">{found.map((v) => <div key={v.id}><Slot v={v} sheet={foundSheet} on={v === pick} skins={counts.get(v.id)} onClick={() => choose(v)} onOpen={() => void useApp.getState().paint(v)} /><span>{NATIONS[v.nation]}, {t("rank")} {ROMAN[v.rank]}</span></div>)}{!found.length && <p className="empty">{t("noMatch")}</p>}</div>
            : <Tree list={list} sheet={sheet} pick={pick} counts={counts} choose={choose} />}
        </section>
      )}
      <section className="lineup">
        <div className="nation-bar">
          <button type="button" className="research" aria-expanded={tree} onClick={() => setTree(!tree)}><Icon name="chevrons" size={18} />{t("allAircraft")}<Icon name="chevrons" size={18} /></button>
          <div role="tablist" aria-label={t("nations")}>{Object.entries(NATIONS).map(([id, name]) => <button key={id} type="button" role="tab" className="tab" title={name} aria-selected={nation === id} onClick={() => go(id, kind)}>{flags[id] && <img src={flags[id]} alt="" />}<span>{name}</span></button>)}</div>
        </div>
        <div className="slots">
          {lineup.map((v) => <div key={v.id} className="slot-place"><Slot v={v} sheet={sheet} on={v === pick} onClick={() => setPick(v)} onOpen={() => void useApp.getState().paint(v)} /><p><span>{t("rank")} {ROMAN[v.rank]}</span><span>{counts.get(v.id) ? <><Icon name="brush" size={11} />{counts.get(v.id)}</> : "–"}</span></p></div>)}
        </div>
        <footer>
          <div role="tablist">{kinds.map(([k, label]) => <button key={k} type="button" role="tab" className="tab" aria-selected={kind === k} onClick={() => go(nation, k)}>{label}</button>)}</div>
          <div className="footer-end">{pick && <ViewTools bare name={pick.short} tank={isTank(pick)} />}<Weather /></div>
        </footer>
      </section>
    </main>
  );
}

function Weather() {
  const t = useText(), now = useApp((s) => s.lighting);
  return <div className="weather" role="radiogroup" aria-label={t("light")}>{(["day", "studio", "dusk"] as const).map((l) => <button key={l} type="button" role="radio" className="tab" aria-checked={now === l} onClick={() => useApp.getState().setLight(l)}>{t(l === "studio" ? "overcast" : l)}</button>)}</div>;
}
