import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { bytes, desktop, type Skin, type Vehicle } from "../api.ts";
import { useFlags, useNations } from "../fleet.ts";
import { useText } from "../i18n.ts";
import { keep, kept, useApp } from "../state.ts";
import { plain } from "../tree.ts";
import { pretty } from "../wardrobe.ts";
import { Compact } from "./Compact.tsx";
import { IconButton, Select, size } from "./controls.tsx";
import { Icon } from "./icons.tsx";
import { openOutside } from "./Live.tsx";
import { Strip } from "./Planes.tsx";
import { folderOf, Portrait, Review, useShown } from "./Skins.tsx";
import { showFile } from "./View.tsx";

type Sort = "new" | "size" | "name";
type Which = "all" | "used" | "unused" | "ours" | "live";
/** Skins for tanks and ships: listed, but there is no model of those here. */
const OTHER = "other";

/** The person's own picture of a skin that has no aircraft to be shown on. */
function usePhoto(skin: Skin | null) {
  const [photo, setPhoto] = useState("");
  useEffect(() => {
    setPhoto("");
    if (!skin?.photo) return;
    let url = "", on = true;
    bytes("skin_photo", { id: skin.id, name: skin.photo }).then((b) => { if (on) setPhoto((url = URL.createObjectURL(new Blob([b])))); }).catch(() => {});
    return () => { on = false; URL.revokeObjectURL(url); };
  }, [skin?.id, skin?.signature]);
  return photo;
}

function Tile({ s, v, more, used, on, marked, any, pick, mark }: { s: Skin; v: Vehicle | undefined; more: number; used: boolean; on: boolean; marked: boolean; any: boolean; pick(): void; mark(): void }) {
  const t = useText(), photo = usePhoto(v ? null : s);
  return (
    <div className="tile" data-id={s.id} aria-current={on} data-any={any || undefined}>
      <button type="button" className="skin-open" onClick={pick} onDoubleClick={() => v && void useApp.getState().paint(v)}>
        {v ? <Portrait v={v} skin={s} /> : <span className="portrait">{photo && <img src={photo} alt="" />}</span>}
        <span className="skin-name">{pretty(s.name)}</span>
        <span className="skin-for"><span>{v ? `${v.short}${more ? ` +${more}` : ""}` : s.vehicles[0] ?? ""}</span><span className="mono">{size(s.bytes)}</span></span>
        <span className="tags">{used && <em>{t("inGame")}</em>}{s.ours && <em>{t("madeHere")}</em>}{s.source && <em>WT Live</em>}</span>
      </button>
      <button type="button" className="box" role="checkbox" aria-checked={marked} aria-label={`${t("select")} ${s.name}`} disabled={!!s.blocked} data-tip={s.blocked ?? undefined} onClick={mark}>{marked && <Icon name="check" size={14} />}</button>
    </div>
  );
}

export function Library() {
  const t = useText(), skins = useApp((s) => s.skins), vehicles = useApp((s) => s.vehicles), chosen = useApp((s) => s.chosen), nations = useNations(), flags = useFlags();
  const [sort, setSort] = useState<Sort>(() => kept("sort", "new")), [which, setWhich] = useState<Which>("all"), [nation, setNation] = useState(""), [query, setQuery] = useState(""), q = plain(useDeferredValue(query));
  const byId = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]), used = useMemo(() => new Set(Object.values(chosen).filter(Boolean).map((s) => s.toLowerCase())), [chosen]);
  /** The aircraft each skin is shown on: the one that wears it in the game, or the first it is made for. */
  const facts = useMemo(() => new Map((skins ?? []).map((s) => {
    const known = s.vehicles.map((id) => byId.get(id)).filter((v) => !!v), inUse = used.has(s.id.toLowerCase());
    return [s.id, { known, inUse, face: (inUse && known.find((v) => chosen[v.id]?.toLowerCase() === s.id.toLowerCase())) || known[0] as Vehicle | undefined }];
  })), [skins, byId, used, chosen]);

  // It opens on what the aircraft wears.
  const [picked, setPicked] = useState(() => useApp.getState().worn(useApp.getState().pick).skin?.id ?? ""), pick = skins?.find((s) => s.id === picked) ?? null;
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set()), [review, setReview] = useState(false), [compacting, setCompacting] = useState(false), [vehicle, setVehicle] = useState(() => useApp.getState().pick);
  const known = pick ? facts.get(pick.id)?.known ?? [] : [], v = known.find((x) => x.id === vehicle) ?? (pick ? facts.get(pick.id)?.face : undefined);
  const take = (s: Skin, on = facts.get(s.id)?.face) => { setPicked(s.id); if (!on) { useApp.setState({ viewing: null }); return; } setVehicle(on.id); useApp.getState().choose(on.id); useApp.getState().wear(on.id, s.id); };

  const present = useMemo(() => { const n = new Set<string>(); for (const f of facts.values()) if (f.known.length) f.known.forEach((x) => n.add(x.nation)); else n.add(OTHER); return n; }, [facts]);
  const list = useMemo(() => (skins ?? []).filter((s) => {
    const f = facts.get(s.id)!;
    return (which === "all" || (which === "used" ? f.inUse : which === "unused" ? !f.inUse : which === "ours" ? s.ours : !!s.source))
      && (!nation || (nation === OTHER ? !f.known.length : f.known.some((x) => x.nation === nation)))
      && (!q || plain(s.id).includes(q) || s.vehicles.some((id) => plain(id).includes(q)) || f.known.some((x) => plain(x.name + x.short).includes(q)));
  }).sort((a, b) => (sort === "size" ? b.bytes - a.bytes : sort === "new" ? b.modified - a.modified : a.name.localeCompare(b.name))), [skins, facts, which, nation, q, sort]);
  // A rescan can remove skins; never keep a mark on something that is gone.
  useEffect(() => { const ids = new Set(skins?.map((s) => s.id)); setMarked((m) => new Set([...m].filter((id) => ids.has(id)))); }, [skins]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center" }); }, [!skins]);

  useShown(v, pick, pick ? pretty(pick.name).slice(0, 26) : undefined);
  const photo = usePhoto(pick && !known.length ? pick : null), viewing = useApp((s) => s.viewing);
  const mark = (id: string) => setMarked((m) => { const n = new Set(m); if (!n.delete(id)) n.add(id); return n; });
  const gone = (skins ?? []).filter((s) => marked.has(s.id));
  if (!skins) return <main className="waiting"><div className="hazard" /></main>;
  return (
    <main className="browse library">
      <aside className="side shelf">
        <div className="line"><input className="field" type="search" placeholder={t("searchSkins")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <Select label={t("show")} value={which} onChange={(w: Which) => setWhich(w)} options={([["all", "allSkins"], ["used", "inGameNote"], ["unused", "notInGame"], ["ours", "madeHere"], ["live", "fromLive"]] as const).map(([value, k]) => ({ value, label: t(k) }))} />
          <Select label={t("sort")} value={sort} onChange={(s) => { setSort(s); keep("sort", s); }} options={[{ value: "new", label: t("sortNew") }, { value: "size", label: t("sortSize") }, { value: "name", label: t("sortName") }]} />
          <IconButton icon="refresh" label={t("refresh")} onClick={() => void useApp.getState().refreshSkins()} /></div>
        <div className="shelf-flags" role="radiogroup" aria-label={t("nations")}>
          <button type="button" role="radio" aria-checked={!nation} onClick={() => setNation("")}>{t("everyNation")}</button>
          {Object.entries(nations).filter(([id]) => present.has(id)).map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={nation === id} aria-label={name} data-tip={name} onClick={() => setNation(nation === id ? "" : id)}>{flags[id] ? <img src={flags[id]} alt="" /> : name}</button>)}
          {present.has(OTHER) && <button type="button" role="radio" aria-checked={nation === OTHER} onClick={() => setNation(nation === OTHER ? "" : OTHER)}>{t("tanksShips")}</button>}
        </div>
        <p className="caption total"><span>{list.length} {t("skins")}</span><span>{size(list.reduce((n, s) => n + s.bytes, 0))} {t("total")}</span></p>
        <div className="rows tiles" ref={box}>
          {list.map((s) => { const f = facts.get(s.id)!; return <Tile key={s.id} s={s} v={s.id === pick?.id && v ? v : f.face} more={f.known.length - 1} used={f.inUse} on={s.id === pick?.id} marked={marked.has(s.id)} any={marked.size > 0} pick={() => take(s)} mark={() => mark(s.id)} />; })}
          {!list.length && <p className="empty">{t("noMatch")}</p>}
        </div>
        <footer className="marked" data-on={gone.length > 0}>
          <span>{gone.length > 0 && <>{gone.length} {t("selected")} · <span className="mono">{size(gone.reduce((n, s) => n + s.bytes, 0))}</span></>}</span>
          <button type="button" className="quiet" disabled={!gone.length} onClick={() => setMarked(new Set())}>{t("clear")}</button>
          <button type="button" className="quiet" disabled={!skins.length} onClick={() => setCompacting(true)}>{t("compact")}</button>
          <button type="button" className="danger" disabled={!gone.length} onClick={() => setReview(true)}>{t("delete")}</button>
        </footer>
      </aside>
      {photo && <img className="skin-photo" src={photo} alt="" />}
      {pick && (
        <div className="hero">
          <p className="caption">{known.length ? v?.name : pick.vehicles.length ? t("tanksShips") : t("noVehicle")}</p>
          <h1>{pretty(pick.name)}</h1>
          {pick.source && <p className="credit">{t("by")} <b>{pick.source.author}</b><button type="button" className="to-live" onClick={() => void openOutside(pick.source!.url)}>{t("openPost")}</button></p>}
          <div className="variants">{known.length > 1 && <Select label={t("planes")} value={v!.id} onChange={(id) => take(pick, byId.get(id))} options={known.map((x) => ({ value: x.id, label: x.name }))} />}{desktop && <button type="button" className="quiet" onClick={() => showFile(folderOf(pick))}><Icon name="folder" size={16} />{t("openFolder")}</button>}</div>
          {viewing && v && <Strip more={[[t("size"), size(pick.bytes)]]}><button type="button" className="primary big" onClick={() => void useApp.getState().paint(v)}>{t("editCopy")}</button></Strip>}
        </div>
      )}
      {review && <Review skins={gone} onClose={() => setReview(false)} />}
      {compacting && <Compact skins={gone.length ? gone : null} onClose={() => setCompacting(false)} />}
    </main>
  );
}
