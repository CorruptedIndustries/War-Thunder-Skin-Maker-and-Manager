import { useEffect, useRef, useState } from "react";
import { call } from "../api.ts";
import type { Tool } from "../engine/stage.ts";
import type { Decal } from "../engine/types.ts";
import { isTank } from "../fleet.ts";
import { useText } from "../i18n.ts";
import { useApp } from "../state.ts";
import { addCoat, addImage, addTaped, addText, duplicate, FONTS, remove, sit } from "./actions.ts";
import { ColorField, Dialog, IconButton, Segments, Slider, Toggle } from "./controls.tsx";
import { ExportDialog } from "./Export.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Dock, metres, percent } from "./Layers.tsx";
import { LayerMenu } from "./LayerMenu.tsx";
import { stage } from "./StageHost.tsx";
import { savePicture } from "./View.tsx";

const TOOLS: { id: Tool; icon: IconName; key: string }[] = [{ id: "move", icon: "move", key: "V" }, { id: "brush", icon: "brush", key: "B" }, { id: "eraser", icon: "eraser", key: "E" }, { id: "picker", icon: "picker", key: "I" }];

function TextDialog({ edit, onClose }: { edit?: Decal; onClose(): void }) {
  const t = useText(), brush = useApp((s) => s.brush);
  const [value, setValue] = useState(edit?.text?.value ?? ""), [font, setFont] = useState(edit?.text?.font ?? FONTS[0]), [color, setColor] = useState(edit?.text?.color ?? brush.color);
  const ok = () => { if (value.trim()) { void addText({ value: value.trim(), font, color }, edit); onClose(); } };
  return (
    <Dialog title={t("write")} onClose={onClose}>
      <div className="line"><input className="field grow" maxLength={60} value={value} aria-label={t("write")} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ok()} /><ColorField value={color} onChange={setColor} /></div>
      <div className="fonts">{FONTS.map((f) => <button key={f} type="button" aria-pressed={f === font} style={{ fontFamily: `"${f}", Inter` }} onClick={() => setFont(f)}>{value.trim() || f}</button>)}</div>
      <div className="actions"><button type="button" className="quiet" onClick={onClose}>{t("cancel")}</button><button type="button" className="primary" disabled={!value.trim()} onClick={ok}>{t("add")}</button></div>
    </Dialog>
  );
}

function Keys({ tank, onClose }: { tank: boolean; onClose(): void }) {
  const t = useText();
  const rows: [string, string][] = [
    ...TOOLS.map((x) => [x.key, t(x.id)] as [string, string]), ...(tank ? [] : [["C", t("sitIn")] as [string, string]]), [t("rightClick"), t("key_menu")], ["M", t("mirror")], [`[  ]  ·  Alt ${t("wheel")}`, t("key_size")], [t("whilePainting"), t("key_line")], [t("rightDrag"), t("key_turn")], [t("middleDrag"), t("key_pan")],
    [t("whileTurning"), t("key_snap")], ["Ctrl V", t("key_image")], ["Ctrl D", t("duplicate")], ["Del", t("delete")], [t("eyeClick"), t("key_solo")], ["Ctrl Z  ·  Ctrl Y", `${t("undo")}, ${t("redo")}`],
  ];
  return <Dialog title={t("keys")} onClose={onClose}><dl className="keys">{rows.map(([k, v]) => <div key={k}><dt className="mono">{k}</dt><dd>{v}</dd></div>)}</dl><div className="actions"><button type="button" className="primary" onClick={onClose}>{t("close")}</button></div></Dialog>;
}

export function Editor() {
  const t = useText(), s = useApp(), project = s.project!;
  const [dialog, setDialog] = useState<null | "text" | "export" | "keys" | Decal>(null);
  const file = useRef<HTMLInputElement>(null), pickImage = () => file.current?.click(), print = useRef<HTMLInputElement>(null);
  const setBrush = (b: Partial<typeof s.brush>) => useApp.setState((x) => ({ brush: { ...x.brush, ...b } }));
  const plane = s.vehicles.find((v) => v.id === project.vehicle), tank = isTank(plane);

  const leave = async () => {
    await sit(false);
    if (project.layers.length) {
      await s.save();
      await stage?.waitForImages();
      const png = await stage?.picture(960, 540);
      if (png) await call("save_preview", { id: project.id }, png).catch(s.fail);
    }
    await s.refreshProjects();
    useApp.setState({ screen: project.layers.length ? "projects" : "planes", project: null, viewing: null, progress: null });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (dialog || (e.target instanceof HTMLInputElement && e.target.type !== "range")) return;
      const a = useApp.getState(), k = e.key.toLowerCase(), l = a.project?.layers.find((x) => x.id === a.selected);
      if (e.ctrlKey || e.metaKey) {
        if (k === "z") { e.preventDefault(); if (e.shiftKey) a.redo(); else a.undo(); }
        if (k === "y") { e.preventDefault(); a.redo(); }
        if (k === "s") { e.preventDefault(); void a.save(); }
        if (k === "d" && l) { e.preventDefault(); duplicate(l); }
        return;
      }
      if (e.altKey) return;
      const tool = TOOLS.find((x) => x.key.toLowerCase() === k);
      if (tool) useApp.setState({ tool: tool.id });
      else if (k === "[" || k === "]") setBrush({ radius: Math.min(3, Math.max(0.005, a.brush.radius * (k === "]" ? 1.2 : 1 / 1.2))) });
      else if (k === "m") setBrush({ mirror: !a.brush.mirror });
      else if (k === "c" && !tank) void sit(a.seat !== "in");
      else if (k === "?") setDialog("keys");
      else if ((k === "delete" || k === "backspace") && l && !l.locked) remove(l);
      else if (k === "escape") useApp.setState({ selected: null, tool: "move" });
    };
    const paste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/")); if (f && !dialog) void addImage(f); };
    window.addEventListener("keydown", key);
    window.addEventListener("paste", paste);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("paste", paste); };
  }, [dialog, tank]);

  const paints = s.tool === "brush" || s.tool === "eraser";
  return (
    <main className="editor">
      <header className="bar">
        <div className="bar-start">
          <button type="button" className="quiet back" onClick={() => void leave()}><Icon name="back" size={14} />{t("back")}</button>
          <input className="title" style={{ "--n": Math.min(42, project.title.length + 1) } as React.CSSProperties} value={project.title} aria-label={t("exportTitle")} maxLength={60} onChange={(e) => s.rename(e.target.value)} />
          <span className="caption saved">{s.saved === "saved" ? plane?.short : t("saving")}</span>
        </div>
        <Segments label={t("view")} value={s.mode} onChange={(mode) => useApp.setState({ mode })} options={[{ value: "3d", label: t("solid") }, { value: "split", label: t("split") }, { value: "flat", label: t("flat") }]} />
        <div className="bar-end">
          <IconButton icon="help" label={t("keys")} keys="?" onClick={() => setDialog("keys")} />
          <IconButton icon="undo" label={t("undo")} keys="Ctrl Z" disabled={!s.history.past.length} onClick={s.undo} />
          <IconButton icon="redo" label={t("redo")} keys="Ctrl Y" disabled={!s.history.future.length} onClick={s.redo} />
          <button type="button" className="primary" onClick={() => setDialog("export")}>{t("export")}</button>
        </div>
      </header>

      <div className="rail" role="toolbar" aria-orientation="vertical">
        {TOOLS.map((x) => <IconButton key={x.id} icon={x.icon} label={t(x.id)} keys={x.key} on={s.tool === x.id} onClick={() => useApp.setState({ tool: x.id })} />)}
        <hr />
        <IconButton icon="image" label={t("image")} onClick={pickImage} />
        {!tank && <IconButton icon="tape" label={t("tapeUp")} onClick={() => print.current?.click()} />}
        <IconButton icon="text" label={t("text")} onClick={() => setDialog("text")} />
        <IconButton icon="camo" label={t("camo")} onClick={() => addCoat("splinter")} />
        <IconButton icon="coat" label={t("coat")} onClick={() => addCoat("solid")} />
        <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp,image/bmp" onChange={(e) => { const f = e.target.files?.[0]; if (f) void addImage(f); e.target.value = ""; }} />
        <input ref={print} type="file" hidden data-for="tape" accept="image/png,image/jpeg,image/webp,image/bmp" onChange={(e) => { const f = e.target.files?.[0]; if (f) void addTaped(f); e.target.value = ""; }} />
      </div>

      <Dock onText={(d) => setDialog(d ?? "text")} onImage={pickImage} />

      <div className="tray" data-on={paints}>
        {s.tool !== "eraser" && <ColorField value={s.brush.color} onChange={(color) => setBrush({ color })} />}
        <Slider label={t("size")} value={s.brush.radius} min={0.005} max={3} curve={2.6} format={(v) => metres(v * 2)} onChange={(radius) => setBrush({ radius })} />
        <Slider label={t("soft")} value={s.brush.hardness} min={0} max={1} format={percent} onChange={(hardness) => setBrush({ hardness })} />
        <Slider label={t("opacity")} value={s.brush.opacity} min={0.02} max={1} format={percent} onChange={(opacity) => setBrush({ opacity })} />
        <Slider label={t("spray")} value={s.brush.spray} min={0} max={1} format={percent} onChange={(spray) => setBrush({ spray })} />
        <Slider label={t("steady")} value={s.brush.steady} min={0} max={60} format={(v) => String(Math.round(v))} onChange={(steady) => setBrush({ steady })} />
        <Toggle on={s.brush.mirror} label={t("mirror")} onChange={(mirror) => setBrush({ mirror })} />
      </div>

      <div className="views">
        {!tank && <><button type="button" className="sit" aria-pressed={s.seat === "in"} data-busy={s.seat === "coming" || undefined} onClick={() => void sit(s.seat !== "in")}>{t(s.seat === "in" ? "getOut" : "cockpit")}</button>
        <i /></>}
        {(["left", "right", "top", "bottom", "front", "back"] as const).map((v) => <button key={v} type="button" onClick={() => void sit(false).then(() => stage?.view(v))}>{t(v === "back" ? "rear" : v)}</button>)}
        <i />
        {(["studio", "day", "dusk"] as const).map((l) => <button key={l} type="button" aria-pressed={s.lighting === l} onClick={() => useApp.getState().setLight(l)}>{t(l === "studio" && s.look === "game" ? "overcast" : l)}</button>)}
        <i />
        {!tank && <IconButton icon="wheels" label={t("wheels")} on={s.wheels} onClick={() => s.show({ wheels: !s.wheels })} />}
        <IconButton icon="camera" label={t("picture")} onClick={() => void savePicture(project.title)} />
      </div>
      <p className="hint" data-on={s.shared && (paints || !!s.selected)}>{t("shared")}</p>

      <p className="hint seat-hint" data-on={s.seat === "in" && !s.selected && !s.shared}>{t("seatHint")}</p>
      <LayerMenu />

      {dialog === "text" && <TextDialog onClose={() => setDialog(null)} />}
      {dialog === "keys" && <Keys tank={tank} onClose={() => setDialog(null)} />}
      {dialog === "export" && <ExportDialog onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === "object" && <TextDialog edit={dialog} onClose={() => setDialog(null)} />}
    </main>
  );
}
