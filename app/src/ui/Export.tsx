import { useState } from "react";
import { call, desktop } from "../api.ts";
import { OVER, replacesOf } from "../engine/types.ts";
import { useText } from "../i18n.ts";
import { keep, kept, useApp } from "../state.ts";
import { Dialog, Segments, size as show } from "./controls.tsx";
import { stage } from "./StageHost.tsx";

/** One byte per two pixels, plus a third for the smaller copies. With something in the alpha it is twice that. */
const estimate = (n: number) => (n * n) / 2 * 1.334;

export function ExportDialog({ onClose }: { onClose(): void }) {
  const t = useText(), project = useApp((s) => s.project!);
  const [parts] = useState(() => [...(stage?.painted() ?? []).map((p) => ({ ...p, surface: false })), ...(stage?.finished() ?? []).map((p) => ({ ...p, surface: true }))]);
  const file = useApp((s) => s.vehicles.find((v) => v.id === project.vehicle)?.file) ?? project.vehicle, [camos] = useState(() => stage?.camouflages() ?? []), [camo, setCamo] = useState<"shown" | "game">(() => kept("camo", "shown"));
  const native = Math.max(1024, ...parts.map((p) => p.size));
  const limit = stage?.renderer.capabilities.maxTextureSize ?? 4096;
  const sizes = [1024, 2048, 4096, 8192].filter((n) => n <= limit && n >= native / 4 && n <= native * 2);
  const [size, setSize] = useState(native), [step, setStep] = useState(-1), [done, setDone] = useState<{ folder: string; path: string } | null>(null);
  // Small parts keep their proportion to the main texture.
  const at = (own: number) => Math.min(limit, Math.max(256, Math.round((own * size) / native)));

  const run = async () => {
    setStep(0);
    try {
      await useApp.getState().save();
      await stage!.waitForImages();
      await call("export_begin");
      for (const [i, p] of parts.entries()) {
        setStep(i);
        // Let the progress paint before the GPU work.
        await new Promise((r) => setTimeout(r, 30));
        const n = at(p.size), px = await stage!.render(p, n, project.base, p.surface);
        // On a tank everything that may take paint is asked for, and what got none needs no file.
        if (px.length && (!p.over || px.some((v, k) => k % 4 === 3 && v > 0))) await call("export_texture", { texture: p.texture, width: n, height: n, surface: p.surface, over: p.over }, px);
      }
      // What the skin underneath changes and nobody painted over stays as it is.
      const base = project.base, rest = base ? replacesOf(Object.fromEntries(Object.entries(base.files).filter(([from]) => !parts.some((p) => p.texture + (p.over ? OVER : "") === from)))) : [];
      if (base && rest.length) await call("export_keep", { skin: base.skin, live: !!base.live, files: rest });
      // Between the paint a tank shows its camouflage, which everybody picks for himself in the game: with it in the skin, all see what is seen here.
      if (camo === "shown") for (const texture of camos) await call("export_camo", { texture });
      setStep(parts.length);
      const made = await call<{ folder: string; path: string }>("export_install", { title: project.title, vehicle: file }, await stage!.portrait(1920, 1080));
      setDone(made);
      // The aircraft wears what was just made for it.
      await useApp.getState().refreshSkins();
      useApp.getState().choose(project.vehicle); useApp.getState().wear(project.vehicle, made.folder);
    } catch (e) { useApp.getState().fail(e); setStep(-1); }
  };

  if (done) {
    return (
      <Dialog title={t("exportDone")} onClose={onClose}>
        <p>{t("exportDoneBody")} <b className="mono">{done.folder}</b>.</p>
        <div className="actions">
          {desktop && <button type="button" className="quiet" onClick={() => void import("@tauri-apps/plugin-opener").then((o) => o.revealItemInDir(done.path)).catch(useApp.getState().fail)}>{t("openFolder")}</button>}
          <button type="button" className="primary" onClick={onClose}>{t("keepPainting")}</button>
        </div>
      </Dialog>
    );
  }
  const busy = step >= 0;
  return (
    <Dialog title={t("export")} onClose={busy ? undefined : onClose}>
      {!parts.length ? <p>{t("exportNothing")}</p> : <>
        <label className="stack"><span>{t("exportTitle")}</span><input className="field" value={project.title} maxLength={60} disabled={busy} onChange={(e) => useApp.getState().rename(e.target.value)} /></label>
        <p className="note">{t("replaceNote")}</p>
        <div className="stack"><span>{t("exportSize")}</span><Segments label={t("exportSize")} value={String(size)} onChange={(v) => !busy && setSize(Number(v))} options={sizes.map((n) => ({ value: String(n), label: String(n) }))} /></div>
        {camos.length > 0 && <div className="stack"><span>{t("camoBetween")}</span><Segments label={t("camoBetween")} value={camo} onChange={(v) => { if (!busy) { setCamo(v); keep("camo", v); } }} options={[{ value: "shown" as const, label: t("camoShown") }, { value: "game" as const, label: t("camoGame") }]} /></div>}
        <ul className="review">{parts.map((p, i) => <li key={`${p.texture}${p.over}`} data-now={i === step}><span>{p.texture}</span><span className="mono">{at(p.size)} px · {show(estimate(at(p.size)) * (p.surface || p.over ? 2 : 1))}</span></li>)}</ul>
        {busy && <div className="hazard" />}
      </>}
      <div className="actions">
        <button type="button" className="quiet" disabled={busy} onClick={onClose}>{t("cancel")}</button>
        {parts.length > 0 && <button type="button" className="primary" disabled={busy || !project.title.trim()} onClick={() => void run()}>{busy ? `${t("exporting")} ${Math.min(step + 1, parts.length)}/${parts.length}` : t("export")}</button>}
      </div>
    </Dialog>
  );
}
