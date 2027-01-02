import { useEffect, useMemo, useRef, useState } from "react";
import { filesOf } from "../engine/types.ts";
import { call, desktop, type Replace, type Skin, type Vehicle } from "../api.ts";
import { pictureOf, useSheet, CELL } from "../fleet.ts";
import { useText } from "../i18n.ts";
import { useLook } from "../looks.ts";
import { useApp } from "../state.ts";
import { plain } from "../tree.ts";
import { pretty, skinsOf, wornBy, type Worn } from "../wardrobe.ts";
import { Dialog, IconButton, size } from "./controls.tsx";
import { Icon } from "./icons.tsx";
import { showFile } from "./View.tsx";

/** What an aircraft wears now, and again whenever the game, the folder or somebody here changes it. */
export function useWorn(vehicle: string | undefined): Worn {
  const skins = useApp((s) => s.skins), chosen = useApp((s) => s.chosen), picks = useApp((s) => s.picks);
  return useMemo(() => (vehicle ? wornBy(vehicle, skins, chosen, picks) : { skin: null, why: "standard" }), [vehicle, skins, chosen, picks]);
}

/** Puts an aircraft in its skin into the large view. Waits for the skins to be read, so nothing is loaded twice. */
export function useShown(v: Vehicle | null | undefined, skin: Skin | null, name?: string) {
  const ready = useApp((s) => s.skins !== null), key = v ? (skin ? `s:${skin.id}:${skin.signature}:${v.id}` : `v:${v.id}`) : "", label = name ?? v?.short;
  useEffect(() => {
    if (!v || !ready) return;
    let on = true;
    // Walking through a list with the arrow keys loads only where it stops.
    const id = setTimeout(async () => {
      try {
        const map = skin ? await call<Replace[]>("skin_map", { id: skin.id, vehicle: v.id }) : null;
        if (on) useApp.setState({ viewing: { key, model: v.model, vehicle: v.id, name: label!, base: skin && map && { skin: skin.id, files: filesOf(map) } } });
      } catch (e) { if (on) useApp.getState().fail(e); }
    }, 120);
    return () => { on = false; clearTimeout(id); };
  }, [key, label, ready]);
}

/** An aircraft in a skin, small. Until that picture is made, the one from the game's menus. */
export function Portrait({ v, skin }: { v: Vehicle | undefined; skin: Skin | null }) {
  const { ref, url } = useLook(v, skin), sheet = useSheet(useMemo(() => (v && !url ? [v] : []), [v, url]));
  return <span className="portrait" ref={ref}>{url ? <img src={url} alt="" draggable={false} /> : v && <i style={{ width: CELL[0], height: CELL[1], ...pictureOf(sheet, v.id) }} />}</span>;
}

/** Everything about to be deleted, once more, and where it goes. */
export function Review({ skins, onClose }: { skins: Skin[]; onClose(): void }) {
  const t = useText(), [busy, setBusy] = useState(false);
  const run = async (permanent: boolean) => {
    setBusy(true);
    try {
      const r = await call<{ removed: string[]; failed: [string, string][]; bytes: number }>("delete_skins", { items: skins.map(({ id, signature }) => ({ id, signature })), permanent });
      const on = useApp.getState().viewing;
      useApp.setState({ viewing: on && skins.some((s) => s.id === on.base?.skin) ? null : on, notice: r.failed.length ? { text: r.failed.map((f) => f.join(": ")).join("\n"), bad: true } : { text: `${size(r.bytes)} ${t("freed")}.`, bad: false } });
    } catch (e) { useApp.getState().fail(e); }
    await useApp.getState().refreshSkins();
    onClose();
  };
  return (
    <Dialog title={t("reviewDelete")} onClose={busy ? undefined : onClose}>
      <ul className="review">{skins.map((s) => <li key={s.id}><span>{s.id}</span><span className="mono">{size(s.bytes)}</span></li>)}</ul>
      <p className="review-total"><b>{skins.length} {t("skins")}</b><b className="mono">{size(skins.reduce((n, s) => n + s.bytes, 0))}</b></p>
      <div className="actions">
        <button type="button" className="quiet" disabled={busy} onClick={onClose}>{t("cancel")}</button>
        <button type="button" className="danger" disabled={busy} data-tip={t("foreverNote")} onClick={() => void run(true)}>{t("forever")}</button>
        <button type="button" className="primary" disabled={busy} onClick={() => void run(false)}>{t("toBin")}</button>
      </div>
    </Dialog>
  );
}

export const folderOf = (s: Skin) => `${useApp.getState().status?.game ?? ""}\\UserSkins\\${s.id.replaceAll("/", "\\")}`;

/** The skin that is on, in words, and what can be done with it. */
export function Wearing({ v, worn }: { v: Vehicle; worn: Worn }) {
  const t = useText(), chosen = useApp((s) => s.chosen[v.id]), [review, setReview] = useState(false), { skin, why } = worn;
  // The game may still name a skin that has been deleted since.
  const there = useApp((s) => chosen !== undefined && (!chosen || skinsOf(s.skins, v.id).some((x) => x.id.toLowerCase() === chosen.toLowerCase())));
  return (
    <div className="wearing">
      <p><b>{skin ? pretty(skin.name) : t("standard")}</b>{skin && <span>{skin.source && `${t("by")} ${skin.source.author}, `}{size(skin.bytes)}</span>}</p>
      {why === "game" ? <span className="from-game"><Icon name="check" size={12} />{t("inGameNote")}</span> : there && <button type="button" className="to-game" onClick={() => useApp.getState().wear(v.id, chosen!)}>{t("backToGame")}</button>}
      {skin && <span className="wearing-tools">
        {desktop && <IconButton icon="folder" label={t("openFolder")} onClick={() => showFile(folderOf(skin))} />}
        <IconButton icon="trash" label={t("delete")} disabled={!!skin.blocked} onClick={() => setReview(true)} />
      </span>}
      {review && skin && <Review skins={[skin]} onClose={() => setReview(false)} />}
    </div>
  );
}

const MANY = 12;

/** Every skin this aircraft has, as pictures: pick one and the aircraft wears it, here and on every other screen. */
export function Cards({ v, worn }: { v: Vehicle; worn: Worn }) {
  const t = useText(), skins = useApp((s) => s.skins), chosen = useApp((s) => s.chosen[v.id]), wear = useApp((s) => s.wear), own = useMemo(() => skinsOf(skins, v.id), [skins, v.id]);
  const [query, setQuery] = useState(""), box = useRef<HTMLDivElement>(null), q = plain(query), shown = q ? own.filter((s) => plain(s.id).includes(q)) : own;
  useEffect(() => setQuery(""), [v.id]);
  useEffect(() => { box.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [v.id, worn.skin?.id]);
  const card = (s: Skin | null) => (
    <button key={s?.id ?? ""} type="button" className="skin-card" data-skin={s?.id ?? ""} aria-current={(worn.skin?.id ?? "") === (s?.id ?? "")} title={s ? pretty(s.name) : undefined}
      onClick={() => wear(v.id, s?.id ?? "")} onDoubleClick={() => void useApp.getState().paint(v)}>
      <Portrait v={v} skin={s} />
      <span className="skin-card-name">{s ? pretty(s.name) : t("standard")}</span>
      {chosen !== undefined && chosen.toLowerCase() === (s?.id ?? "").toLowerCase() && <em>{t("inGame")}</em>}
    </button>
  );
  return (
    <>
      {own.length > MANY && <input className="field" type="search" placeholder={t("searchSkins")} value={query} onChange={(e) => setQuery(e.target.value)} />}
      <div className="skin-cards" ref={box}>{!q && card(null)}{shown.map(card)}{!!q && !shown.length && <p className="empty">{t("noMatch")}</p>}</div>
    </>
  );
}

/** The next or the previous skin, for the arrow keys. */
export function stepSkin(v: Vehicle, by: number) {
  const a = useApp.getState(), ids = ["", ...skinsOf(a.skins, v.id).map((s) => s.id)], next = ids[ids.indexOf(a.worn(v.id).skin?.id ?? "") + by];
  if (next !== undefined) a.wear(v.id, next);
}

/** The panel at the right in the War Thunder look, where the game has its own list of skins. */
export function Rack({ v }: { v: Vehicle }) {
  const t = useText(), open = useApp((s) => s.racked), worn = useWorn(v.id), n = useApp((s) => skinsOf(s.skins, v.id).length);
  return (
    <aside className="rack" data-open={open}>
      <h2><span>{t("skinsTitle")}</span><span className="mono">{n}</span><button type="button" className="fold" aria-expanded={open} aria-label={t("skinsTitle")} onClick={() => useApp.getState().show({ racked: !open })}><Icon name="chevron" size={16} /></button></h2>
      {open && <><Cards v={v} worn={worn} /><Wearing v={v} worn={worn} /><button type="button" className="plate" onClick={() => useApp.getState().openLive(v)}>{t("moreLive")}</button></>}
    </aside>
  );
}
