import { useEffect, useRef, useState } from "react";
import { bytes } from "../api.ts";
import { BLENDS, FINISHES, inside, STYLES, TAPES, TAPINGS, type Coat, type Decal, type Layer, type Shape } from "../engine/types.ts";
import { useText } from "../i18n.ts";
import { useApp } from "../state.ts";
import { pretty } from "../wardrobe.ts";
import { addCoat, addPaint, addShape, drawShape, duplicate, paletteFor, remove, retape, SHAPES, show } from "./actions.ts";
import { ColorField, IconButton, Segments, Select, Slider, Toggle, usePopover } from "./controls.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { stage } from "./StageHost.tsx";
import { tapeColor } from "./tape.ts";

export const metres = (v: number) => (v < 0.995 ? `${Math.max(1, Math.round(v * 100))} cm` : `${v.toFixed(1)} m`);
export const percent = (v: number) => `${Math.round(v * 100)} %`;

/** A drag on a control is one undo step: remember the layers when it starts, close it when it ends. */
function useQuiet() {
  const before = useRef<Layer[] | null>(null);
  return {
    change: (id: string, c: Partial<Layer>) => { before.current ??= useApp.getState().project!.layers; useApp.getState().patch(id, c, true); },
    done: () => { if (before.current) useApp.getState().settle(before.current); before.current = null; },
  };
}

const pictures = new Map<string, Promise<ImageBitmap>>();
const picture = (name: string) => { let p = pictures.get(name); if (!p) pictures.set(name, (p = bytes("image", { name }).then((b) => createImageBitmap(new Blob([b]))))); return p; };

/** What is on the layer: the image itself, the real pattern, or the strokes on the aircraft seen from above. */
function Thumb({ layer }: { layer: Layer | null }) {
  const ref = useRef<HTMLCanvasElement>(null), outline = useApp((s) => s.outline);
  useEffect(() => {
    const c = ref.current!, g = c.getContext("2d")!;
    let on = true;
    g.globalCompositeOperation = "source-over";
    g.clearRect(0, 0, 144, 96);
    if (layer?.kind === "decal") {
      void picture(layer.image).then((b) => { if (!on) return; const k = Math.min(128 / b.width, 80 / b.height), w = b.width * k; g.save(); g.translate(72, 48); g.scale(layer.flip ? -1 : 1, layer.tip ? -1 : 1); g.drawImage(b, -w / 2, (-b.height * k) / 2, w, b.height * k);
        g.globalCompositeOperation = "destination-out"; g.lineCap = g.lineJoin = "round";
        for (const s of layer.erased ?? []) { g.globalAlpha = s.opacity; g.lineWidth = s.radius * 2 * w; g.beginPath(); for (let i = 0; i < s.points.length; i += 6) g.lineTo(s.points[i] * w, -s.points[i + 1] * w); if (s.points.length === 6) g.lineTo(s.points[0] * w + 0.01, -s.points[1] * w); g.stroke(); }
        g.restore(); }).catch(() => {});
    } else if (outline) {
      g.drawImage(outline.image, 0, 0);
      g.globalCompositeOperation = "source-atop";
      if (layer?.kind === "coat" && stage) {
        const t = document.createElement("canvas"); t.width = 144; t.height = 96;
        t.getContext("2d")!.putImageData(stage.painter.swatch(layer), 0, 0);
        g.drawImage(t, 0, 0);
      } else if (layer?.kind === "paint") {
        g.lineCap = g.lineJoin = "round";
        for (const s of layer.strokes) for (const side of s.mirror ? [1, -1] : [1]) {
          g.strokeStyle = s.erase ? "#4a4a55" : s.color;
          g.globalAlpha = s.opacity;
          g.lineWidth = Math.max(2.5, s.radius * 2 * outline.scale);
          g.beginPath();
          for (let i = 0; i < s.points.length; i += 6) g.lineTo(...outline.at(s.points[i], s.points[i + 2] * side));
          if (s.points.length === 6) g.lineTo(...outline.at(s.points[0] + 0.01, s.points[2] * side));
          g.stroke();
        }
        g.globalAlpha = 1;
      }
    }
    return () => { on = false; };
  }, [layer, outline]);
  return <canvas ref={ref} className="thumb" width={144} height={96} aria-hidden="true" />;
}

const ICON = { paint: "brush", decal: "image", coat: "coat" } as const;
function useLabel() {
  const t = useText();
  return (l: Layer) => l.name || (l.kind === "coat" ? (l.style === "solid" ? t("fill") : t(`style_${l.style}`)) : l.kind === "paint" ? t("painting") : l.text ? l.text.value : t("image"));
}

function ShapeButton({ kind, onClick }: { kind: Shape; onClick(): void }) {
  const t = useText(), ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { drawShape(ref.current!, kind, "#f4f4f2", 64); }, [kind]);
  return <button type="button" className="shape" aria-label={t(`shape_${kind}`)} data-tip={t(`shape_${kind}`)} onClick={onClick}><canvas ref={ref} /></button>;
}

export function AddMenu({ onImage, onText }: { onImage(): void; onText(): void }) {
  const t = useText(), { open, setOpen, box } = usePopover();
  const go = (fn: () => void) => () => { setOpen(false); fn(); };
  const item = (icon: IconName, label: string, fn: () => void) => <button type="button" onClick={go(fn)}><Icon name={icon} size={20} /><span>{label}</span></button>;
  return (
    <div className="add" ref={box}>
      <button type="button" className="add-button" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="plus" size={12} />{t("add")}</button>
      {open && (
        <div className="add-menu" role="menu" aria-label={t("addLayer")}>
          {item("brush", t("painting"), addPaint)}
          {item("image", t("image"), onImage)}
          {item("text", t("write"), onText)}
          {item("camo", t("camo"), () => addCoat("splinter"))}
          {item("coat", t("fill"), () => addCoat("solid"))}
          <p className="caption">{t("shape")}</p>
          <div className="shapes">{(Object.keys(SHAPES) as Shape[]).map((k) => <ShapeButton key={k} kind={k} onClick={go(() => void addShape(k))} />)}</div>
        </div>
      )}
    </div>
  );
}

const ROW = 60;
export function Layers({ onText, onImage }: { onText(d?: Decal): void; onImage(): void }) {
  const t = useText(), label = useLabel(), layers = useApp((s) => s.project!.layers), base = useApp((s) => s.project!.base), selected = useApp((s) => s.selected), { edit, patch, set } = useApp.getState();
  const [naming, setNaming] = useState(""), [drag, setDrag] = useState<{ id: string; from: number; dy: number } | null>(null);
  const shown = [...layers].reverse();
  const to = drag ? Math.min(shown.length - 1, Math.max(0, drag.from + Math.round(drag.dy / ROW))) : -1;
  const start = useRef<{ y: number; i: number; id: string } | null>(null);

  const solo = (id: string) => edit((l) => { const only = l.every((x) => x.visible === (x.id === id)); return l.map((x) => ({ ...x, visible: only || x.id === id })); });
  const drop = () => {
    if (drag && to !== drag.from) edit((l) => { const r = [...l].reverse(), [x] = r.splice(drag.from, 1); r.splice(to, 0, x); return r.reverse(); });
    setDrag(null);
    start.current = null;
  };
  return (
    <section className="panel layers">
      <header className="panel-head"><h2><i>01</i>{t("layers")}</h2><AddMenu onImage={onImage} onText={() => onText()} /></header>
      <div className="layer-list" data-dragging={!!drag}>
        {shown.map((l, i) => {
          const within = l.kind === "decal" && inside(l.sets);
          const offset = !drag ? 0 : l.id === drag.id ? drag.dy : drag.from < i && i <= to ? -ROW : to <= i && i < drag.from ? ROW : 0;
          const notes = [within && t("cockpit"), l.kind === "coat" && l.style !== "solid" && t("camo"), l.blend !== "normal" && t(`blend_${l.blend}`), l.finish !== "keep" && t(`finish_${l.finish}`), l.opacity < 1 && percent(l.opacity)].filter(Boolean);
          return (
            <div key={l.id} className="layer" aria-current={l.id === selected} data-hidden={!l.visible} data-held={l.id === drag?.id} style={{ transform: offset ? `translateY(${offset}px)` : undefined }}>
              <button type="button" className="layer-pick" aria-label={label(l)}
                onPointerDown={(e) => { if (e.button === 0) { start.current = { y: e.clientY, i, id: l.id }; e.currentTarget.setPointerCapture(e.pointerId); } }}
                onPointerMove={(e) => { const s = start.current; if (!s) return; const dy = e.clientY - s.y; if (drag || Math.abs(dy) > 6) setDrag({ id: s.id, from: s.i, dy }); }}
                onPointerUp={drop} onPointerCancel={() => { setDrag(null); start.current = null; }}
                onClick={() => { if (!drag) { set({ selected: l.id }); void show(l); } }} onContextMenu={(e) => { e.preventDefault(); set({ selected: l.id, menu: { id: l.id, x: e.clientX, y: e.clientY } }); }} onDoubleClick={() => setNaming(l.id)}
                onKeyDown={(e) => { if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); edit((x) => { const k = x.findIndex((y) => y.id === l.id), j = k + (e.key === "ArrowUp" ? 1 : -1); if (j < 0 || j >= x.length) return x; const n = [...x]; [n[k], n[j]] = [n[j], n[k]]; return n; }); } }}>
                <Thumb layer={l} />
                <span className="layer-text">
                  {naming === l.id ? null : <span className="layer-name">{label(l)}</span>}
                  <span className="caption">{notes.length ? notes.join(" · ") : <Icon name={l.kind === "decal" ? (l.text ? "text" : l.shape ? "shape" : "image") : ICON[l.kind]} size={13} />}</span>
                </span>
              </button>
              {naming === l.id && <input className="layer-rename" autoFocus defaultValue={label(l)} maxLength={40} onFocus={(e) => e.target.select()} onBlur={(e) => { patch(l.id, { name: e.target.value.trim() }); setNaming(""); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setNaming(""); }} />}
              <button type="button" className="layer-mini" data-on={l.locked} aria-label={l.locked ? t("unlock") : t("lock")} aria-pressed={l.locked} onClick={() => patch(l.id, { locked: !l.locked })}><Icon name="lock" size={15} /></button>
              <button type="button" className="layer-mini" data-on="true" aria-label={l.visible ? t("hide") : t("show")} aria-pressed={l.visible} onClick={(e) => (e.altKey ? solo(l.id) : patch(l.id, { visible: !l.visible }))}><Icon name={l.visible ? "eye" : "eyeOff"} size={17} /></button>
            </div>
          );
        })}
        <div className="layer ground"><div className="layer-pick"><Thumb layer={null} /><span className="layer-text"><span className="layer-name">{base ? pretty(base.skin.split("/").at(-1)!) : t("original")}</span></span></div></div>
        {!layers.length && <p className="layers-empty">{t("noLayersBody")}</p>}
      </div>
      <Inspector key={selected ?? ""} onText={onText} />
    </section>
  );
}

function Styles({ l }: { l: Coat }) {
  const t = useText(), { patch } = useApp.getState();
  const refs = useRef<(HTMLCanvasElement | null)[]>([]);
  useEffect(() => { STYLES.forEach((style, i) => { const c = refs.current[i]; if (c && stage) c.getContext("2d")!.putImageData(stage.painter.swatch({ ...l, style, colors: style === l.style ? l.colors : paletteFor(style), scale: 1.6, seed: 1, angle: 0, soft: style === "blotch" || style === "fade" ? 0.3 : 0 }, 96, 56), 0, 0); }); }, [l.style, l.colors]);
  return (
    <div className="styles" role="radiogroup" aria-label={t("pattern")}>
      {STYLES.map((s, i) => (
        <button key={s} type="button" role="radio" aria-checked={s === l.style} onClick={() => s !== l.style && patch(l.id, { style: s, colors: s === "solid" ? [l.colors[0]] : paletteFor(s), soft: s === "blotch" || s === "fade" ? 0.3 : 0 })}>
          <canvas ref={(c) => { refs.current[i] = c; }} width={96} height={56} /><span>{t(`style_${s}`)}</span>
        </button>
      ))}
    </div>
  );
}

function Inspector({ onText }: { onText(d: Decal): void }) {
  const t = useText(), label = useLabel(), l = useApp((s) => s.project!.layers.find((x) => x.id === s.selected)), { patch } = useApp.getState();
  const quiet = useQuiet(), photo = useRef<HTMLInputElement>(null), tank = useApp((s) => !!s.facts?.tank);
  if (!l) return null;
  const q = (c: Partial<Coat> | Partial<Decal> | Partial<Layer>) => quiet.change(l.id, c as Partial<Layer>);
  const within = l.kind === "decal" && inside(l.sets), erased = l.kind !== "paint" && !!l.erased?.length;
  return (
    <div className="inspector" data-locked={l.locked}>
      <header className="panel-head"><h2><i>02</i>{label(l)}</h2>
        <div className="layer-tools">
          {l.kind === "decal" && <IconButton icon="flip" label={t("flipSide")} on={l.flip} onClick={() => patch(l.id, { flip: !l.flip })} />}
          {l.kind === "decal" && <IconButton icon="flipUp" label={t("flipUp")} on={!!l.tip} onClick={() => patch(l.id, { tip: !l.tip })} />}
          <IconButton icon="copy" label={t("duplicate")} keys="Ctrl D" onClick={() => duplicate(l)} />
          <IconButton icon="trash" label={t("delete")} keys="Del" onClick={() => remove(l)} />
        </div>
      </header>
      <div className="inspector-body">
        {l.kind === "coat" && <>
          <Styles l={l} />
          <div className="palette">
            {l.colors.map((c, i) => <ColorField key={i} value={c} onChange={(v) => q({ colors: l.colors.map((x, k) => (k === i ? v : x)) })} onDone={quiet.done} />)}
            {l.style !== "solid" && l.colors.length < 4 && <IconButton icon="plus" label={t("color")} onClick={() => patch(l.id, { colors: [...l.colors, "#8b5cf6"] })} />}
            {l.style !== "solid" && l.colors.length > 2 && <button type="button" className="minus" aria-label={`${t("delete")}: ${t("color")}`} onClick={() => patch(l.id, { colors: l.colors.slice(0, -1) })}>−</button>}
            {l.style !== "solid" && l.style !== "fade" && <IconButton icon="dice" label={t("shuffle")} onClick={() => patch(l.id, { seed: Math.floor(Math.random() * 900) + 1 })} />}
          </div>
          {l.style !== "solid" && l.style !== "fade" && <Slider label={t("size")} value={l.scale} min={0.2} max={8} curve={2} format={metres} onChange={(scale) => q({ scale })} onDone={quiet.done} />}
          {["blotch", "tiger", "fade"].includes(l.style) && <Slider label={t("soft")} value={1 - l.soft} min={0} max={1} format={percent} onChange={(v) => q({ soft: 1 - v })} onDone={quiet.done} />}
          {l.style !== "solid" && l.style !== "triangles" && <Slider label={t("turn")} value={l.angle} min={0} max={90} step={5} format={(v) => `${Math.round(v)}°`} onChange={(angle) => q({ angle: Math.round(angle / 5) * 5 })} onDone={quiet.done} />}
        </>}
        {l.kind === "decal" && <>
          {l.shape && <div className="line spread"><span>{t("color")}</span><ColorField value={l.shape.color} onChange={(color) => void addShape(l.shape!.kind, color, l)} /></div>}
          {l.text && <button type="button" className="ticked" onClick={() => onText(l)}>{t("write")}</button>}
          {l.tape && <>
            <div className="line spread"><span>{t("tape")}</span><div className="tapes" role="radiogroup" aria-label={t("tape")}>{TAPES.map((c) => <button key={c} type="button" role="radio" aria-checked={l.tape!.color === c} aria-label={t(`tape_${c}`)} data-tip={t(`tape_${c}`)} style={{ background: tapeColor(c) }} onClick={() => void retape(l, { color: c })} />)}</div></div>
            <Segments label={t("tape")} value={l.tape.how} onChange={(how) => void retape(l, { how })} options={TAPINGS.map((h) => ({ value: h, label: t(`taping_${h}`) }))} />
            <Toggle on={l.tape.edge} label={t("tapeEdge")} onChange={(edge) => void retape(l, { edge })} />
            <button type="button" className="ticked" onClick={() => photo.current?.click()}>{t("otherPicture")}</button>
            <input ref={photo} type="file" hidden accept="image/png,image/jpeg,image/webp,image/bmp" onChange={(e) => { const f = e.target.files?.[0]; if (f) void retape(l, {}, f); e.target.value = ""; }} />
          </>}
          {within && <p className="note">{t("insideNote")}</p>}
          <Slider label={t("width")} value={l.width} min={0.02} max={within ? 1.2 : 12} curve={2.4} format={metres} onChange={(width) => q({ width })} onDone={quiet.done} />
          <Toggle on={l.mirror} label={t("mirror")} onChange={(mirror) => patch(l.id, { mirror })} />
        </>}
        {erased && <button type="button" className="ticked" onClick={() => patch(l.id, { erased: undefined })}>{t("unerase")}</button>}
        <Slider label={t("opacity")} value={l.opacity} min={0} max={1} format={percent} onChange={(opacity) => q({ opacity })} onDone={quiet.done} />
        <Slider label={t(tank ? "wear" : "detail")} value={l.detail} min={0} max={1} format={percent} onChange={(detail) => q({ detail })} onDone={quiet.done} />
        <div className="line spread"><span>{t("blend")}</span><Select label={t("blend")} value={l.blend} onChange={(blend) => patch(l.id, { blend })} options={BLENDS.map((b) => ({ value: b, label: t(`blend_${b}`) }))} /></div>
        <div className="finishes" role="radiogroup" aria-label={t("finish")}>
          {/* The game shows no metal under the paint of a tank, so there would be nothing to see. */}
          {FINISHES.filter((f) => !tank || (f !== "metal" && f !== "chrome")).map((f) => <button key={f} type="button" role="radio" aria-checked={l.finish === f} data-finish={f} onClick={() => patch(l.id, { finish: f })}><i /><span>{t(`finish_${f}`)}</span></button>)}
        </div>
      </div>
    </div>
  );
}

export function Dock({ onText, onImage }: { onText(d?: Decal): void; onImage(): void }) {
  const t = useText(), [panel, setPanel] = useState<"layers" | "parts">("layers");
  return (
    <aside className="dock">
      <Segments label={t("layers")} value={panel} onChange={(v: "layers" | "parts") => setPanel(v)} options={[{ value: "layers", label: t("layers") }, { value: "parts", label: t("parts") }]} />
      {panel === "layers" ? <Layers onText={onText} onImage={onImage} /> : <Parts />}
    </aside>
  );
}

function Parts() {
  const t = useText(), parts = useApp((s) => s.parts), flat = useApp((s) => s.flat), model = useApp((s) => s.project!.model), tank = useApp((s) => !!s.facts?.tank);
  const label = (x: string) => x.replace(new RegExp(`^${model}_?`), "").replace(/_[ca]$|^[ca]$/, "").replaceAll("_", " ").trim() || t("main");
  return (
    <section className="panel parts">
      {(["body", "details", "stores", "cockpit"] as const).map((role, n) => {
        const list = parts.filter((p) => p.role === role);
        if (!list.length) return null;
        return (
          <div key={role} className="part-group">
            <h3><i>{`0${n + 1}`}</i>{t(tank && role === "stores" ? "extras" : tank && role === "details" ? "fittings" : role)}</h3>
            {role === "cockpit" && <p className="note">{t("cockpitNote")}</p>}
            {list.map((p) => (
              <div key={p.key} className="part" data-off={!p.visible} aria-current={p.key === flat}>
                <button type="button" className="part-name" onClick={() => { stage?.showFlat(p.key); useApp.setState({ flat: p.key }); }}><span>{label(p.texture)}</span><span className="mono">{p.size}</span></button>
                <IconButton icon={p.unlocked ? "open" : "lock"} label={p.unlocked ? t("unlocked") : t("locked")} on={p.unlocked} onClick={() => stage?.setPart(p.key, { unlocked: !p.unlocked })} />
                <IconButton icon={p.visible ? "eye" : "eyeOff"} label={p.visible ? t("hide") : t("show")} onClick={() => stage?.setPart(p.key, { visible: !p.visible })} />
              </div>
            ))}
          </div>
        );
      })}
    </section>
  );
}
