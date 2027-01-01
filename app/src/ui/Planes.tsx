import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { bytes, type ProjectInfo, type Vehicle } from "../api.ts";
import { CELL, pictureOf, rating, ROMAN, useFlags, useNations, useSheet, type Sheet } from "../fleet.ts";
import { useText } from "../i18n.ts";
import { useApp } from "../state.ts";
import { plain } from "../tree.ts";
import { Segments } from "./controls.tsx";
import { Icon } from "./icons.tsx";
import { Cards, stepSkin, useShown, useWorn, Wearing } from "./Skins.tsx";
import { ViewTools, viewKey } from "./View.tsx";

/** True figures under the aircraft, measured from its model. */
export function Strip({ more, children }: { more: [string, string][]; children?: ReactNode }) {
  const t = useText(), f = useApp((s) => s.facts), loading = useApp((s) => !!s.progress), size = useApp((s) => Math.max(0, ...s.parts.filter((p) => p.role === "body").map((p) => p.size)));
  const m = (v?: number) => (v && !loading ? `${v.toFixed(1)} m` : "–");
  const cells: [string, string][] = [...more, [t("length"), m(f?.length)], [t("span"), m(f?.span)], [t("height"), m(f?.height)], [t("texture"), size && !loading ? `${size} px` : "–"]];
  return <div className="strip">{cells.map(([k, v]) => <div key={k}><span className="caption">{k}</span><b>{v}</b></div>)}{children}</div>;
}

/** The aircraft's picture from the game's menus, cut from its sheet and shown smaller. */
function Shot({ v, sheet }: { v: Vehicle; sheet: Sheet | null }) {
  return <span className="shot"><i style={{ width: CELL[0], height: CELL[1], ...pictureOf(sheet, v.id) }} /></span>;
}

/** Skins somebody started on this aircraft, one press from going on. */
function Started({ list }: { list: ProjectInfo[] }) {
  const t = useText(), [images, setImages] = useState<Record<string, string>>({}), shown = list.slice(0, 3), key = shown.map((p) => p.id + p.modified).join();
  useEffect(() => {
    let on = true;
    const urls: string[] = [];
    for (const p of shown) void bytes("project_preview", { id: p.id }).then((b) => { if (!on) return; const u = URL.createObjectURL(new Blob([b])); urls.push(u); setImages((m) => ({ ...m, [p.id]: u })); }).catch(() => {});
    return () => { on = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [key]);
  if (!shown.length) return null;
  return <div className="started"><span className="caption">{t("continueIt")}</span>{shown.map((p) => <button key={p.id} type="button" onClick={() => void useApp.getState().openProject(p.id)}>{images[p.id] ? <img src={images[p.id]} alt="" /> : <i />}<span>{p.title}</span></button>)}</div>;
}

const MINE = "mine";

export function Planes() {
  const t = useText(), all = useApp((s) => s.vehicles), nations = useNations(), flags = useFlags(), projects = useApp((s) => s.projects), favourites = useApp((s) => s.favourites), recent = useApp((s) => s.recent), favour = useApp((s) => s.favour);
  // Carry on with the aircraft that was looked at last, whichever look or list it came from.
  const last = useMemo(() => all.find((v) => v.id === useApp.getState().pick), []);
  const [nation, setNation] = useState(() => { const n = localStorage.getItem("hangar.nation"); return n === MINE ? n : last?.nation ?? n ?? "usa"; });
  const [kind, setKind] = useState<"aviation" | "helicopters">(last?.kind === "helicopters" ? "helicopters" : "aviation");
  const [query, setQuery] = useState("");
  const byId = useMemo(() => new Map(all.map((v) => [v.id, v])), [all]);
  // Kept by id: another language brings a new list with new names.
  const pick = byId.get(useApp((s) => s.pick)) ?? null, setPick = (v: Vehicle) => useApp.getState().choose(v.id), worn = useWorn(pick?.id);
  useShown(pick, worn.skin);
  const q = plain(useDeferredValue(query)), mine = !q && nation === MINE;
  const list = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);

  /** What the list holds, under its headings. */
  const groups = useMemo((): [string, string, Vehicle[]][] => {
    const of = (ids: string[]) => ids.map((id) => byId.get(id)).filter((v) => !!v);
    if (mine) return ([["f", t("favourites"), of(favourites)], ["r", t("recent"), of(recent.filter((id) => !favourites.includes(id)))]] as [string, string, Vehicle[]][]).filter((g) => g[2].length);
    const m = new Map<string, Vehicle[]>();
    if (q) for (const v of all.filter((v) => plain(v.name + v.short + v.id).includes(q)).slice(0, 150)) m.set(v.nation, [...(m.get(v.nation) ?? []), v]);
    else for (const v of all.filter((v) => v.nation === nation && v.kind === kind).reverse()) m.set(String(v.rank), [...(m.get(String(v.rank)) ?? []), v]);
    return [...m].map(([k, l]) => [k, q ? nations[k] ?? k : `${t("rank")} ${ROMAN[Number(k)]}`, l]);
  }, [all, byId, nation, kind, q, mine, favourites, recent, nations, t]);
  const flat = useMemo(() => groups.flatMap((g) => g[2]), [groups]), sheet = useSheet(flat);

  // Something real in the frame from the first second: the highest-ranked aircraft of the nation.
  useEffect(() => { if (flat[0] && !q && (!pick || (!mine && (pick.nation !== nation || pick.kind !== kind)))) setPick(flat[0]); }, [nation, kind, all]);
  useEffect(() => { const on = list.current?.querySelector('[aria-current="true"]'); if (on) on.scrollIntoView({ block: "center" }); else list.current?.scrollTo(0, 0); }, [nation, kind]);

  const step = (d: number) => {
    const i = pick ? flat.indexOf(pick) : -1, next = flat[Math.min(flat.length - 1, Math.max(0, i + d))];
    if (!next) return;
    setPick(next);
    requestAnimationFrame(() => list.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); step(e.key === "ArrowDown" ? 1 : -1); }
      else if (e.key === "Enter" && pick && (typing || !(e.target instanceof HTMLButtonElement))) void useApp.getState().paint(pick);
      else if (e.key === "Escape" && typing) { setQuery(""); search.current?.blur(); }
      else if (typing || !pick) return;
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); stepSkin(pick, e.key === "ArrowRight" ? 1 : -1); }
      else if (e.key === "/") { e.preventDefault(); search.current?.focus(); }
      else if (e.key.toLowerCase() === "f") favour(pick.id);
      else viewKey(e, pick.short);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [flat, pick]);

  const go = (id: string) => { setQuery(""); setNation(id); localStorage.setItem("hangar.nation", id); };
  const own = pick ? (projects ?? []).filter((p) => p.vehicle === pick.id) : [], star = !!pick && favourites.includes(pick.id);
  return (
    <main className="browse planes">
      <div className="flags" role="radiogroup" aria-label={t("nations")}>
        <button type="button" role="radio" aria-checked={mine} aria-label={t("favourites")} data-tip={t("favourites")} onClick={() => go(MINE)}><Icon name={mine ? "starOn" : "star"} size={24} /></button>
        <hr />
        {Object.entries(nations).map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={!q && nation === id} aria-label={name} data-tip={name} onClick={() => go(id)}>{flags[id] ? <img src={flags[id]} alt="" /> : <span>{name.slice(0, 3)}</span>}</button>)}
      </div>
      <aside className="side">
        <input ref={search} className="field" type="search" placeholder={t("search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        {q || mine ? <h2 className="side-title">{q ? `${t("planes")}: ${flat.length}${flat.length === 150 ? "+" : ""}` : t("yours")}</h2> : <Segments label={t("planes")} value={kind} onChange={(k) => setKind(k)} options={[{ value: "aviation" as const, label: t("aviation") }, { value: "helicopters" as const, label: t("helicopters") }]} />}
        <div className="rows" ref={list}>
          {groups.map(([key, title, group]) => (
            <section key={key}>
              <h3>{q && flags[key] && <img src={flags[key]} alt="" />}<span>{title}</span><span>{group.length}</span></h3>
              {group.map((v) => (
                <div key={v.id} className="row plane" data-id={v.id} data-special={v.special || undefined} aria-current={v === pick}>
                  <button type="button" onClick={() => setPick(v)} onDoubleClick={() => void useApp.getState().paint(v)}><Shot v={v} sheet={sheet} /><span className="row-name">{v.short}</span><span className="mono">{rating(v.br[1])}</span></button>
                  <button type="button" className="row-star" aria-label={`${t("favourite")}: ${v.short}`} aria-pressed={favourites.includes(v.id)} onClick={() => favour(v.id)}><Icon name={favourites.includes(v.id) ? "starOn" : "star"} size={15} /></button>
                </div>
              ))}
            </section>
          ))}
          {!flat.length && <p className="empty">{t(mine ? "noFavourites" : "noMatch")}</p>}
        </div>
      </aside>
      {pick && <ViewTools name={pick.short} />}
      {pick && (
        <div className="hero sheet">
          <div className="sheet-top"><div className="sheet-head">
            <p className="caption">{flags[pick.nation] && <img src={flags[pick.nation]} alt="" />}<span>{nations[pick.nation]}</span><span>{t("rank")} {ROMAN[pick.rank]}</span>{pick.special && <span>{t(`special_${pick.special}`)}</span>}</p>
            <h1><span>{pick.name}</span><button type="button" className="icon-button" aria-label={t("favourite")} aria-pressed={star} data-tip={`${t("favourite")}  F`} onClick={() => favour(pick.id)}><Icon name={star ? "starOn" : "star"} size={22} /></button></h1>
          </div><Started list={own} /></div>
          <div className="wardrobe"><Wearing v={pick} worn={worn} /><Cards v={pick} worn={worn} /></div>
          <div className="sheet-foot">
            <Strip more={[[t("br"), rating(pick.br[1])]]} />
            <div className="sheet-actions">
              <button type="button" className="ticked" onClick={() => useApp.getState().openLive(pick)}>{t("moreLive")}</button>
              <button type="button" className="primary big" onClick={() => void useApp.getState().paint(pick)}>{t(worn.skin ? "editCopy" : "paint")}</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
