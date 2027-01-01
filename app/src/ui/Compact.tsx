import { useEffect, useMemo, useRef, useState } from "react";
import { call, type Skin } from "../api.ts";
import { useText, type Key } from "../i18n.ts";
import { useApp } from "../state.ts";
import { pretty } from "../wardrobe.ts";
import { Dialog, size, Toggle } from "./controls.tsx";
import { Icon } from "./icons.tsx";

/** What one skin could save: as it is, and what each of the two switches adds. `files` are the leftovers by name. */
type Saving = { id: string; name: string; signature: string; bytes: number; saves: number; large: number; spare: number; solid: number; plain: number; wide: number; files: { name: string; bytes: number }[] };
type Done = { bytes: number; skins: { id: string; bytes: number; files: number }[]; failed: [string, string][]; stopped: boolean };
type Progress = { done: number; of: number; skin: string };

/** Not worth a line in the list. */
const LEAST = 1 << 20;
/** Jobs are numbered so that calling one off never stops the next. */
let last = 0;
const packed = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
const number = () => (last = Math.max(Date.now(), last + 1));

/** Looks at the given skins, or at all of them, and makes smaller what the person leaves ticked. */
export function Compact({ skins, onClose }: { skins: Skin[] | null; onClose(): void }) {
  const t = useText();
  const [found, setFound] = useState<Saving[] | null>(null), [progress, setProgress] = useState<Progress | null>(null), [done, setDone] = useState<Done | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set()), [large, setLarge] = useState(false), [spare, setSpare] = useState(false);
  const [busy, setBusy] = useState(true), [stopping, setStopping] = useState(false), [at, setAt] = useState(0);
  const job = useRef(0), box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mine = (job.current = number());
    call<{ skins: Saving[] }>("compact_plan", { job: mine }, skins ? packed(skins.map((s) => s.id)) : undefined).then((p) => { if (job.current === mine) { setFound(p.skins); setBusy(false); } },
      (e) => { if (job.current === mine) { useApp.getState().fail(e); onClose(); } });
    return () => { job.current = 0; void call("compact_cancel", { job: mine }).catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!busy) return;
    let on = true;
    const id = setInterval(() => void call<Progress>("compact_progress").then((p) => { if (on) setProgress(p); }).catch(() => {}), 250);
    return () => { on = false; clearInterval(id); setProgress(null); };
  }, [busy]);
  // Each step has its own button to press next.
  useEffect(() => { (box.current?.querySelector<HTMLElement>(".primary:not(:disabled)") ?? box.current?.querySelector<HTMLElement>(".actions button"))?.focus(); }, [busy, !found, !done]);

  const gain = (s: Saving, l = large, p = spare) => s.saves + (l ? s.large : 0) + (p ? s.spare : 0);
  const list = useMemo(() => (found ?? []).filter((s) => gain(s) >= LEAST).sort((a, b) => gain(b) - gain(a)), [found, large, spare]), ticked = list.filter((s) => !off.has(s.id));
  const total = (l: boolean, p: boolean) => (found ?? []).reduce((n, s) => n + (!off.has(s.id) && gain(s, l, p) >= LEAST ? gain(s, l, p) : 0), 0), saved = total(large, spare);
  const more = { large: total(true, spare) - total(false, spare), spare: total(large, true) - total(large, false) }, any = { large: found?.some((s) => s.large >= LEAST), spare: found?.some((s) => s.spare >= LEAST) };
  const why = (s: Saving) => ([["whyPlain", s.plain], ["whySolid", s.solid], ["whyLarge", large && s.wide], ["whySpare", spare && s.spare]] as [Key, number | boolean][]).filter(([, n]) => n).map(([k]) => t(k)).join(" · ");
  const tick = (ids: string[], on: boolean) => setOff((was) => { const n = new Set(was); for (const id of ids) if (on) n.delete(id); else n.add(id); return n; });
  // The list is one stop for Tab; the arrows walk in it.
  const walk = (e: React.KeyboardEvent) => {
    const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -1e9, End: 1e9 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = Math.min(list.length - 1, Math.max(0, at + by));
    setAt(next);
    box.current?.querySelectorAll<HTMLElement>(".saving-rows [data-id]")[next]?.focus();
  };

  const run = async () => {
    const mine = (job.current = number());
    setBusy(true);
    try {
      const r = await call<Done>("compact_run", { options: { large, spare }, job: mine }, packed(ticked.map(({ id, signature }) => ({ id, signature }))));
      setDone(r);
      setBusy(false);
      await useApp.getState().refreshSkins();
    } catch (e) { useApp.getState().fail(e); await useApp.getState().refreshSkins(); onClose(); }
  };
  const stop = () => { setStopping(true); void call("compact_cancel", { job: job.current }).catch(() => {}); };

  const working = busy && !!found, bar = progress && progress.of > 0 ? progress.done / progress.of : 0;
  return (
    <Dialog title={t("compactTitle")} onClose={working ? undefined : onClose}>
      <div className="compact" ref={box}>
        {busy ? (
          <>
            <div className="line spread"><p className="grow">{t(found ? "compactWorking" : "compactLooking")}{progress?.skin && <> <b>{pretty(progress.skin)}</b></>}</p>
              {bar > 0 && <span className="mono">{found ? `${size(progress!.done)} / ${size(progress!.of)}` : `${progress!.done} / ${progress!.of}`}</span>}</div>
            <div className="fetch-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bar * 100)} style={{ "--at": `${bar * 100}%` } as React.CSSProperties}><i /></div>
            {found && <p>{t("compactBin")}</p>}
            <div className="actions">{found ? <button type="button" className="quiet" disabled={stopping} onClick={stop}>{t("stop")}</button> : <button type="button" className="quiet" onClick={onClose}>{t("cancel")}</button>}</div>
          </>
        ) : done ? (
          <>
            <p className="saved-total"><span>{t("compactDone")}</span><b className="mono">{done.bytes ? size(done.bytes) : "0 MB"}</b></p>
            {done.stopped && <p>{t("compactStopped")}</p>}
            {done.bytes > 0 && <p>{t("compactEmpty")}</p>}
            {done.failed.length > 0 && <><p><b>{t("compactKept")}</b></p><ul className="review">{done.failed.map(([file, reason]) => <li key={file}><span>{file}<small>{reason}</small></span></li>)}</ul></>}
            <div className="actions"><button type="button" className="primary" onClick={onClose}>{t("close")}</button></div>
          </>
        ) : !list.length && !any.large && !any.spare ? (
          <><p>{t("compactNothing")}</p><div className="actions"><button type="button" className="primary" onClick={onClose}>{t("close")}</button></div></>
        ) : (
          <>
            <div className="compact-body">
            <p>{t("compactNote")}</p>
            {list.length > 0 && <div className="saving-rows" role="group" aria-label={t("skinsTitle")} onKeyDown={walk}>
              <button type="button" className="saving head" role="checkbox" aria-checked={ticked.length === list.length ? true : ticked.length ? "mixed" : false} onClick={() => tick(list.map((s) => s.id), ticked.length < list.length)}>
                <i className="box">{ticked.length > 0 && <Icon name={ticked.length === list.length ? "check" : "close"} size={14} />}</i><b>{ticked.length} {t("skins")}</b><b className="mono">{size(saved)}</b></button>
              {list.map((s, i) => (
                <button key={s.id} type="button" className="saving" role="checkbox" data-id={s.id} aria-checked={!off.has(s.id)} tabIndex={i === Math.min(at, list.length - 1) ? 0 : -1} onFocus={() => setAt(i)} onClick={() => tick([s.id], off.has(s.id))}>
                  <i className="box">{!off.has(s.id) && <Icon name="check" size={14} />}</i><span>{pretty(s.name)}<small>{why(s)}</small></span><span className="mono">{size(s.bytes)} → <b>{size(s.bytes - gain(s))}</b></span></button>))}
            </div>}
            {any.large && <div className="extra"><Toggle on={large} label={t("compactLarge")} onChange={setLarge} /><span className="mono">{size(more.large)}</span><p>{t("compactLargeNote")}</p></div>}
            {any.spare && <div className="extra"><Toggle on={spare} label={t("compactSpare")} onChange={setSpare} /><span className="mono">{size(more.spare)}</span><p>{t("compactSpareNote")}</p>
              {spare && <ul className="review">{ticked.flatMap((s) => s.files.map((f) => <li key={`${s.id}/${f.name}`}><span>{s.id}/{f.name}</span><span className="mono">{size(f.bytes)}</span></li>))}</ul>}</div>}
            </div>
            <p>{t("compactBin")}</p>
            <div className="actions"><button type="button" className="quiet" onClick={onClose}>{t("cancel")}</button><button type="button" className="primary wide" disabled={!ticked.length} onClick={() => void run()}>{t("compact")} <span className="mono">{size(saved)}</span></button></div>
          </>
        )}
      </div>
    </Dialog>
  );
}
