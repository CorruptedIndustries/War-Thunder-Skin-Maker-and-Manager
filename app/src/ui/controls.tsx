import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons.tsx";

export function IconButton({ icon, label, onClick, on, disabled, keys }: { icon: IconName; label: string; onClick(): void; on?: boolean; disabled?: boolean; keys?: string }) {
  return (
    <button type="button" className="icon-button" aria-label={label} aria-pressed={on} data-tip={keys ? `${label}  ${keys}` : label} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
    </button>
  );
}

export function Slider({ label, value, min, max, step = 0.01, curve = 1, format, onChange, onDone }: {
  label: string; value: number; min: number; max: number; step?: number; curve?: number; format(v: number): string; onChange(v: number): void; onDone?(): void;
}) {
  // Sizes feel even when small values get more of the track.
  const at = Math.pow((value - min) / (max - min), 1 / curve);
  return (
    <label className="slider">
      <span className="slider-head"><span>{label}</span><output>{format(value)}</output></span>
      <input type="range" min={0} max={1} step={curve === 1 ? step / (max - min) : 0.002} value={at} style={{ "--at": `${at * 100}%` } as React.CSSProperties}
        onChange={(e) => onChange(min + Math.pow(Number(e.target.value), curve) * (max - min))} onPointerUp={onDone} onKeyUp={onDone} />
    </label>
  );
}

export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange(v: T): void; label: string }) {
  return (
    <div className="segments" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

export const Toggle = ({ on, label, onChange }: { on: boolean; label: string; onChange(v: boolean): void }) => (
  <button type="button" className="toggle" role="switch" aria-checked={on} onClick={() => onChange(!on)}><i /><span>{label}</span></button>
);

const toHsv = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
};
const toHex = (h: number, s: number, v: number) => {
  const f = (n: number) => { const k = (n + h / 60) % 6; return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, "0"); };
  return `#${f(5)}${f(3)}${f(1)}`;
};

/** Paint colours aircraft actually wear, then plain ones. */
const SWATCHES = ["#0b0b0c", "#f2f2ee", "#8d9499", "#5d656b", "#3a4148", "#6f7c86", "#4c5a3c", "#6b6a45", "#a08a63", "#7fa3bf", "#23405e", "#b3202a", "#e6b31e", "#e2622a", "#f08fb4", "#8b5cf6"];

export function ColorField({ value, onChange, onDone }: { value: string; onChange(hex: string): void; onDone?(): void }) {
  const [open, setOpen] = useState(false);
  const [hsv, setHsv] = useState(() => toHsv(value));
  const [typed, setTyped] = useState(value);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { setTyped(value); setHsv((was) => (toHex(was.h, was.s, was.v) === value ? was : toHsv(value))); }, [value]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", away); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
  }, [open]);
  const put = (h: number, s: number, v: number) => { setHsv({ h, s, v }); onChange(toHex(h, s, v)); };
  const drag = (fn: (x: number, y: number) => void) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    else if (!e.buttons) return;
    const r = e.currentTarget.getBoundingClientRect();
    fn(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
  };
  const sv = drag((x, y) => put(hsv.h, x, 1 - y)), hue = drag((x) => put(x * 359.9, hsv.s, hsv.v));
  return (
    <div className="color" ref={box}>
      <button type="button" className="color-chip" aria-label={value} aria-expanded={open} style={{ background: value }} onClick={() => setOpen(!open)} />
      {open && (
        <div className="color-pop">
          <div className="color-sv" style={{ background: `linear-gradient(transparent, #000), linear-gradient(90deg, #fff, hsl(${hsv.h} 100% 50%))` }} onPointerDown={sv} onPointerMove={sv} onPointerUp={onDone}>
            <i style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: value }} />
          </div>
          <div className="color-hue" onPointerDown={hue} onPointerMove={hue} onPointerUp={onDone}><i style={{ left: `${hsv.h / 3.6}%` }} /></div>
          <div className="color-swatches">{SWATCHES.map((c) => <button key={c} type="button" aria-label={c} style={{ background: c }} onClick={() => { onChange(c); onDone?.(); }} />)}</div>
          <input className="field mono" spellCheck={false} value={typed} aria-label="Hex" onChange={(e) => { setTyped(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onChange(e.target.value.toLowerCase()); }} onBlur={onDone} />
        </div>
      )}
    </div>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose?(): void; children: ReactNode }) {
  // Escape asks for what closing means now, not when the dialog opened: nothing, while it is at work.
  const ref = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, .primary, button")?.focus();
    const key = (e: KeyboardEvent) => {
      // An open colour picker takes the first Escape.
      if (e.key === "Escape" && !ref.current?.querySelector(".color-pop")) { e.stopPropagation(); close.current?.(); }
      if (e.key !== "Tab") return;
      const all = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled), input")];
      const i = all.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey ? i <= 0 : i === all.length - 1) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0)?.focus(); }
    };
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("keydown", key, true); back?.focus(); };
  }, []);
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref}><h2>{title}</h2>{children}</div>
    </div>
  );
}

export const size = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : b >= 1 << 20 ? `${Math.round(b / (1 << 20))} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Closes on a press outside or Escape. */
export function usePopover() {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("pointerdown", away, true); window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  return { open, setOpen, box };
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange(v: T): void }) {
  const { open, setOpen, box } = usePopover();
  const move = (e: React.KeyboardEvent) => {
    const i = options.findIndex((o) => o.value === value), d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (d) { e.preventDefault(); onChange(options[(i + d + options.length) % options.length].value); }
  };
  return (
    <div className="select" ref={box}>
      <button type="button" className="select-button" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${options.find((o) => o.value === value)?.label}`} onClick={() => setOpen(!open)} onKeyDown={move}>
        <span>{options.find((o) => o.value === value)?.label}</span><Chevron />
      </button>
      {open && <div className="select-list" role="listbox" aria-label={label}>{options.map((o) => <button key={o.value} type="button" role="option" aria-selected={o.value === value} onClick={() => { onChange(o.value); setOpen(false); }}>{o.label}</button>)}</div>}
    </div>
  );
}

export const Chevron = () => <svg className="chevron" width="14" height="10" viewBox="0 0 14 10" aria-hidden="true"><path d="M1 1l4 4-4 4M13 1L9 5l4 4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>;
