import { useEffect, useLayoutEffect, useRef } from "react";
import type { Decal } from "../engine/types.ts";
import { useText } from "../i18n.ts";
import { useApp } from "../state.ts";
import { copyAcross, duplicate, remove } from "./actions.ts";
import { Icon, type IconName } from "./icons.tsx";

/** What a right click on a picture offers, at the pointer. */
export function LayerMenu() {
  const t = useText(), menu = useApp((s) => s.menu), l = useApp((s) => s.project?.layers.find((x) => x.id === s.menu?.id)), { patch } = useApp.getState();
  const box = useRef<HTMLDivElement>(null), shut = () => useApp.setState({ menu: null });
  useLayoutEffect(() => {
    const e = box.current;
    if (!e || !menu) return;
    e.style.left = `${Math.max(8, Math.min(menu.x, innerWidth - e.offsetWidth - 8))}px`;
    e.style.top = `${Math.max(8, Math.min(menu.y, innerHeight - e.offsetHeight - 8))}px`;
    e.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) shut(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); shut(); return; }
      const d = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const all = [...box.current!.querySelectorAll("button")];
      all[(all.indexOf(document.activeElement as HTMLButtonElement) + d + all.length) % all.length].focus();
    };
    window.addEventListener("pointerdown", away, true); window.addEventListener("wheel", away, true); window.addEventListener("keydown", key, true); window.addEventListener("blur", shut);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("wheel", away, true); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", shut); };
  }, [menu]);
  if (!menu || !l) return null;
  const item = (icon: IconName, label: string, run: () => void, on?: boolean) => <button type="button" role="menuitem" aria-pressed={on} onClick={() => { shut(); run(); }}><Icon name={icon} size={20} /><span>{label}</span></button>;
  const d = l.kind === "decal" ? (l as Decal) : null, free = !l.locked;
  return (
    <div className="add-menu layer-menu" role="menu" ref={box} onContextMenu={(e) => e.preventDefault()}>
      {d && free && <>
        {item("flip", t("flipSide"), () => patch(d.id, { flip: !d.flip }), d.flip)}
        {item("flipUp", t("flipUp"), () => patch(d.id, { tip: !d.tip }), !!d.tip)}
        {item("across", t("across"), () => copyAcross(d))}
        <hr />
      </>}
      {item("copy", t("duplicate"), () => duplicate(l))}
      {free && item("trash", t("delete"), () => remove(l))}
    </div>
  );
}
