import { useEffect, useMemo, useRef, useState } from "react";
import { call, desktop, type Contents, type Post, type Replace, type Skin, type Vehicle } from "../api.ts";
import { NONE, offered, picksAircraft, short } from "../filters.ts";
import { useText } from "../i18n.ts";
import { DRY, picture, useLive, type Sort } from "../live.ts";
import { useApp } from "../state.ts";
import { matcher, plain, tagsFor } from "../tree.ts";
import { Segments, Select, size } from "./controls.tsx";
import { Icon } from "./icons.tsx";
import { LiveFilters } from "./LiveFilters.tsx";
import { Strip } from "./Planes.tsx";

const when = (s: number, lang: string) => new Date(s * 1000).toLocaleDateString(lang === "en" ? "en-GB" : lang, { day: "numeric", month: "short", year: "numeric" });

export async function openOutside(url: string) {
  if (!desktop) return void window.open(url, "_blank", "noopener");
  try { await (await import("@tauri-apps/plugin-opener")).openUrl(url); } catch (e) { useApp.getState().fail(e); }
}

function Photo({ url, className, alt = "" }: { url?: string; className?: string; alt?: string }) {
  const [src, setSrc] = useState(""), ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    setSrc("");
    if (!url) return;
    let on = true;
    // Only what is about to be seen is loaded.
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); picture(url).then((u) => { if (on) setSrc(u); }, () => {}); } }, { rootMargin: "300px" });
    o.observe(ref.current!);
    return () => { on = false; o.disconnect(); };
  }, [url]);
  return <span ref={ref} className={`photo ${className ?? ""}`}>{src && <img src={src} alt={alt} draggable={false} />}</span>;
}

/** An aircraft by name, or any hashtag. */
function Finder() {
  const t = useText(), all = useApp((s) => s.vehicles), { label, find } = useLive();
  const [text, setText] = useState(""), [at, setAt] = useState(-1), [open, setOpen] = useState(false), q = plain(text);
  const hits = useMemo(() => (q.length > 1 ? all.filter((v) => v.pictured && plain(v.name + v.short).includes(q)).sort((a, b) => a.short.length - b.short.length).slice(0, 7) : []), [q, all]);
  const byVehicle = (v: Vehicle) => {
    const { only, lists } = useLive.getState(), rest = { ...only, vehicle: "" };
    // The filters stay where this aircraft still fits them; a model would be a second, different aircraft.
    const stay = lists && lists !== "none" && offered(lists, rest, "vehicle", true).some((c) => c.value === v.id);
    setText(""); setOpen(false); void find({ tags: tagsFor(v), label: v.short, named: true, only: stay ? rest : NONE });
  };
  const byText = () => {
    const words = text.toLowerCase().split(/[\s,#]+/).filter(Boolean);
    if (!words.length) return;
    setText(""); setOpen(false);
    void find({ tags: [...new Set(words.flatMap((w) => [w.replace(/[^\p{L}\p{N}]+/gu, "_"), w.replace(/[^\p{L}\p{N}]+/gu, "")]))], label: words.map((w) => `#${w}`).join(" "), named: false });
  };
  return (
    <div className="finder" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      {label && <button type="button" className="chip" aria-label={`${t("clear")} ${label}`} onClick={() => void find({ tags: [], label: "", named: false })}>{label}<Icon name="close" size={10} /></button>}
      <input className="field" type="search" placeholder={t("searchLive")} value={text} onChange={(e) => { setText(e.target.value); setAt(-1); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(-1, Math.min(hits.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); }
          if (e.key === "Enter") { if (hits[at]) byVehicle(hits[at]); else byText(); }
          if (e.key === "Escape") setOpen(false);
        }} />
      {open && q.length > 1 && <div className="hits" role="listbox">{hits.map((v, i) => <button key={v.id} type="button" role="option" aria-selected={i === at} onClick={() => byVehicle(v)}><span>{v.name}</span></button>)}<button type="button" role="option" aria-selected={false} onClick={byText}><span className="mono">#{text.trim().replace(/^#/, "").replace(/\s+/g, " #")}</span></button></div>}
    </div>
  );
}

function Card({ p, names }: { p: Post; names: string }) {
  const lang = useApp((s) => s.lang);
  return (
    <article className="card post">
      <button type="button" className="card-open" aria-label={p.title} onClick={() => useLive.getState().look(p)}><Photo url={p.pictures[0]?.url} /></button>
      <footer><div><b>{p.title}</b><span>{p.author}{names && ` · ${names}`}</span></div></footer>
      <p className="counts mono"><span><Icon name="like" size={12} />{short(p.likes)}</span><span><Icon name="download" size={12} />{short(p.downloads)}</span><span>{size(p.bytes)}</span><span>{when(p.created, lang)}</span></p>
    </article>
  );
}

function Detail({ p }: { p: Post }) {
  const t = useText(), s = useLive(), vehicles = useApp((x) => x.vehicles), lang = useApp((x) => x.lang), viewing = useApp((x) => x.viewing);
  const byId = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const inside = s.contents[p.id], got = s.got?.post === p.id ? s.got.skins : null, known = (ids: string[]) => ids.filter((v) => byId.has(v));
  const fits = known((inside && inside !== "none" ? (inside as Contents).vehicles : []) ?? []), others = inside && inside !== "none" ? inside.vehicles.length - fits.length : 0;
  const [photo, setPhoto] = useState(0), [pick, setPick] = useState<Skin | null>(null), [vehicle, setVehicle] = useState(""), [off, setOff] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { const first = got?.find((x) => known(x.vehicles).length) ?? got?.[0] ?? null; setPick(first); setVehicle(first ? known(first.vehicles)[0] ?? "" : ""); setOff(new Set()); }, [got]);
  useEffect(() => {
    const v = byId.get(vehicle);
    if (!pick || !v || !pick.vehicles.includes(vehicle)) { useApp.setState({ viewing: null }); return; }
    let on = true;
    call<Replace[]>("skin_map", { id: pick.id, vehicle, live: true }).then((map) => {
      if (on) useApp.setState({ viewing: { key: `l:${p.id}:${pick.id}:${vehicle}`, model: v.model, name: v.short, base: { skin: pick.id, live: true, files: Object.fromEntries(map.map((r) => [r.from, r.to])) } } });
    }).catch(useApp.getState().fail);
    return () => { on = false; };
  }, [pick, vehicle]);

  const done = s.installed[p.id], all = got ?? [], chosen = all.filter((x) => !off.has(x.id)), can = pick ? known(pick.vehicles) : [];
  const act = got
    ? <button type="button" className="primary big" disabled={!chosen.length} onClick={() => void s.install(chosen.map((x) => x.id))}>{done ? t("installAgain") : t("install")}</button>
    : <button type="button" className="primary big" disabled={!!s.progress} onClick={() => void s.download()}>{t(inside && !fits.length ? "downloadIt" : "showOn")}</button>;
  return (
    <main className="browse live-one">
      <aside className="side wide">
        <button type="button" className="quiet back" onClick={() => { s.look(null); useApp.setState({ viewing: null }); }}><Icon name="back" size={14} />{t("back")}</button>
        <div className="post-head"><h1>{p.title}</h1><p>{t("by")} <b>{p.author}</b> · {when(p.created, lang)}</p>
          <p className="counts mono"><span><Icon name="like" size={12} />{short(p.likes)}</span><span><Icon name="download" size={12} />{short(p.downloads)}</span><span>{size(p.bytes)}</span></p></div>
        <div className="post-body">
          <h3>{t("fits")}</h3>
          {!inside ? <p className="note">{t("checking")}</p> : inside === "none" ? <p className="note">{t("fitsUnknown")}</p>
            : <p className="fits">{fits.map((v) => byId.get(v)!.short).filter((n, i, a) => a.indexOf(n) === i).join(", ")}{others > 0 && <span>{fits.length > 0 && " · "}{others} {t("notAircraft")}</span>}</p>}
          {all.length > 1 && <><h3>{t("inThisPost")}</h3><ul className="variants-list">{all.map((x) => (
            <li key={x.id} aria-current={x.id === pick?.id}>
              <button type="button" className="box" role="checkbox" aria-checked={!off.has(x.id)} aria-label={`${t("install")} ${x.name}`} onClick={() => setOff((o) => { const n = new Set(o); if (!n.delete(x.id)) n.add(x.id); return n; })}>{!off.has(x.id) && <Icon name="check" size={14} />}</button>
              <button type="button" onClick={() => { setPick(x); setVehicle(known(x.vehicles)[0] ?? ""); }}><span>{x.name}</span><span className="mono">{size(x.bytes)}</span></button>
            </li>))}</ul></>}
          {p.text && <><h3>{t("fromAuthor")}</h3><p className="words">{p.text}</p></>}
          <button type="button" className="quiet outside" onClick={() => void openOutside(p.url)}>{t("openPost")}<Icon name="outside" size={14} /></button>
        </div>
      </aside>
      {!viewing && <div className="gallery"><Photo key={photo} className="large" url={p.pictures[photo]?.url} alt={p.title} />{p.pictures.length > 1 && <div className="gallery-strip">{p.pictures.slice(0, 12).map((x, i) => <button key={x.url} type="button" aria-label={`${t("image")} ${i + 1}`} aria-current={i === photo} onClick={() => setPhoto(i)}><Photo url={x.url} /></button>)}</div>}</div>}
      <div className="hero">
        {can.length > 1 && <div className="variants"><Select label={t("planes")} value={vehicle} onChange={setVehicle} options={can.map((v) => ({ value: v, label: byId.get(v)!.name }))} /></div>}
        {s.progress
          ? <div className="fetch" role="status"><div className="line spread"><span>{t(s.progress.unpacking ? "unpacking" : "downloading")}</span><span className="mono">{size(s.progress.done)} / {size(s.progress.of)}</span></div><div className="fetch-bar" style={{ "--at": `${Math.min(100, (s.progress.done / Math.max(1, s.progress.of)) * 100)}%` } as React.CSSProperties}><i /></div><button type="button" className="quiet" onClick={() => void call("live_cancel")}>{t("stop")}</button></div>
          : viewing ? <Strip more={[[t("size"), size(pick?.bytes ?? 0)]]}>{act}</Strip>
          : <div className="strip"><div className="strip-note"><span>{got ? t("liveNo3d") : t("liveNote")}</span></div>{act}</div>}
      </div>
    </main>
  );
}

export function LiveScreen() {
  const t = useText(), s = useLive(), vehicles = useApp((x) => x.vehicles), match = useMemo(() => matcher(vehicles), [vehicles]), end = useRef<HTMLDivElement>(null), scroll = useRef(0), box = useRef<HTMLElement>(null);
  const about = useMemo(() => new Map(s.posts.map((p) => [p.id, match(p)])), [s.posts, match]);
  const tagged = s.tags.length > 0, shown = picksAircraft(s.only, tagged) ? s.posts.filter((p) => about.get(p.id)?.likely) : s.posts;
  // Among tanks and ships, an aircraft's name on a card would only be a wrong guess.
  const names = !["tank", "ship"].includes(s.only.vehicleType);
  useEffect(() => { if (s.page < 0 && !s.busy && !s.problem) void s.find(); void s.load(); }, []);
  useEffect(() => {
    if (s.open || !end.current) return;
    if (box.current) box.current.scrollTop = scroll.current;
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) void useLive.getState().next(); }, { rootMargin: "400px" });
    o.observe(end.current);
    return () => o.disconnect();
  }, [s.open, s.posts.length, s.page, s.problem]);
  if (s.open) return <Detail key={s.open.id} p={s.open} />;
  const sort = (v: Sort) => void s.find({ sort: v, days: v === "created" ? 0 : s.days || 30 });
  return (
    <main className="projects live" ref={box} onScroll={(e) => { scroll.current = e.currentTarget.scrollTop; }}>
      <div className="live-bar">
        <Finder />
        <Segments label={t("sort")} value={s.sort} onChange={sort} options={[{ value: "created", label: t("sortNew") }, { value: "rating", label: t("sortRated") }, { value: "downloads", label: t("sortDownloads") }]} />
        {s.sort !== "created" && <Select label={t("period")} value={String(s.days)} onChange={(d) => void s.find({ days: Number(d) })} options={[{ value: "7", label: t("week") }, { value: "30", label: t("month") }, { value: "0", label: t("allTime") }]} />}
        {s.lists === "none"
          ? !tagged && <Segments label={t("vehicles")} value={s.only.vehicleType === "all" ? "all" : "air"} onChange={(v) => s.choose("vehicleType", v === "air" ? "" : "all")} options={[{ value: "air", label: t("planes") }, { value: "all", label: t("everything") }]} />
          : s.lists ? <LiveFilters lists={s.lists} />
          // Their line is held while they are on the way, so the cards do not jump when they arrive.
          : <div className="live-filters" />}
      </div>
      {shown.length > 0 && <div className="cards">{shown.map((p) => <Card key={p.id} p={p} names={names ? (about.get(p.id)?.list ?? []).slice(0, 2).map((v) => v.short).join(", ") : ""} />)}</div>}
      {s.problem ? <div className="live-state"><p>{s.problem}</p><button type="button" className="ticked" onClick={() => void s.next()}>{t("retry")}</button></div>
        : s.busy ? <div className="live-state"><div className="hazard" /></div>
        : s.more && s.dry >= DRY ? <div className="live-state">{!shown.length && <p>{t("liveSoFar")}</p>}<button type="button" className="ticked further" onClick={() => void s.next(true)}>{t("liveFurther")}</button></div>
        : !shown.length && !s.more ? <div className="live-state"><p>{t("noPosts")}</p></div> : null}
      <div ref={end} className="live-end" />
    </main>
  );
}
