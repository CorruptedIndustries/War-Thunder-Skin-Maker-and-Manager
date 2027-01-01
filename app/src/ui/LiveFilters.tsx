/** The filters of WT Live's own page: nation, type, class and model, each narrowed by the ones before it. */
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Lists } from "../api.ts";
import { fold, narrowing, NONE, offered, short, typeShown, type Key } from "../filters.ts";
import { NATIONS, useFlags, useNations } from "../fleet.ts";
import { useText } from "../i18n.ts";
import { useLive } from "../live.ts";
import { useApp } from "../state.ts";
import { Chevron } from "./controls.tsx";

type Option = { value: string; label: string; count?: number; icon?: string; group?: string; words?: string[] };

/** Types in the order the game's menus have them; whatever else the site lists comes after. */
const TYPES = ["aircraft", "helicopter", "tank", "ship"];
const place = (list: readonly string[], v: string) => { const i = list.indexOf(v); return i < 0 ? list.length : i; };

/** A Select for long lists: it stays open while the arrows move, shows counts, and can be searched. */
function Pick({ name, value, options, always, search, onChange }: {
  /** The filter's own name, which the button shows while nothing is chosen, unless the choice says it itself. */
  name: string; value: string; options: Option[]; always?: boolean; search?: string; onChange(v: string): void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [at, setAt] = useState(0), [right, setRight] = useState(false);
  const button = useRef<HTMLButtonElement>(null), field = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), id = useId();
  const words = useMemo(() => (search ? options.map((o) => (o.words ?? [o.label]).map(fold)) : []), [options, search]);
  const q = fold(query), rows = useMemo(() => (q ? options.filter((o, i) => o.value && words[i].some((w) => w.includes(q))) : options), [options, words, q]);
  const grouped = useMemo(() => new Set(options.map((o) => o.group).filter(Boolean)).size > 1, [options]);
  const chosen = options.find((o) => o.value === value), any = !value || value === "all", says = value || always ? chosen?.label ?? value : name;

  const start = () => { setQuery(""); setAt(Math.max(0, options.findIndex((o) => o.value === value))); setRight(button.current!.getBoundingClientRect().left + (search ? 370 : 280) > innerWidth); setOpen(true); };
  const shut = () => { setOpen(false); button.current?.focus(); };
  const take = (o: Option) => { shut(); if (o.value !== value) onChange(o.value); };
  useLayoutEffect(() => { if (open) (field.current ?? box.current)?.focus({ preventScroll: true }); }, [open]);
  // Thousands of rows: they are built once for a search, and the arrows only move a mark between them.
  const built = useMemo(() => rows.map((o, i) => (
    <Fragment key={o.value}>
      {grouped && o.group && o.group !== rows[i - 1]?.group && <p role="presentation">{o.group}</p>}
      <button id={`${id}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={o.value === value} data-value={o.value}>
        {o.icon && <img src={o.icon} alt="" />}<span>{o.label}</span>{!!o.count && <small>{short(o.count)}</small>}
      </button>
    </Fragment>
  )), [rows, grouped, value, id]);
  // The marked row stays in sight. Only the list moves, never the page under it.
  useLayoutEffect(() => {
    const list = box.current, row = document.getElementById(`${id}-${at}`);
    list?.querySelector("[data-at]")?.removeAttribute("data-at");
    if (!list || !row) return;
    row.setAttribute("data-at", "");
    if (row.offsetTop < list.scrollTop) list.scrollTop = at ? row.offsetTop : 0;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }, [open, at, built]);

  const key = (e: React.KeyboardEvent) => {
    const step = ({ ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 } as Record<string, number>)[e.key];
    if (!open) { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); start(); } return; }
    if (step) setAt((i) => Math.max(0, Math.min(rows.length - 1, i + step)));
    else if (!search && (e.key === "Home" || e.key === "End")) setAt(e.key === "Home" ? 0 : rows.length - 1);
    else if (e.key === "Enter" || (!search && e.key === " ")) { if (rows[at]) take(rows[at]); }
    else if (e.key === "Escape") { e.stopPropagation(); shut(); }
    else return;
    e.preventDefault();
  };

  return (
    <div className="select pick" onKeyDown={key} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <button ref={button} type="button" className="select-button" aria-haspopup="listbox" aria-expanded={open} aria-label={`${name}: ${value || always ? says : options[0]?.label}`} data-any={any || undefined} onClick={() => (open ? setOpen(false) : start())}>
        {value && chosen?.icon && <img src={chosen.icon} alt="" />}<span>{says}</span><Chevron />
      </button>
      {open && (
        <div className="select-list pick-list" data-wide={search ? true : undefined} data-right={right || undefined}>
          {search && <input ref={field} className="field" type="search" role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={rows[at] && `${id}-${at}`} aria-label={search} placeholder={search} value={query} onChange={(e) => { setQuery(e.target.value); setAt(0); }} />}
          <div ref={box} id={id} className="pick-rows" role="listbox" aria-label={name} tabIndex={-1} aria-activedescendant={!search && rows[at] ? `${id}-${at}` : undefined}
            onClick={(e) => { const row = (e.target as Element).closest<HTMLElement>("[data-value]"), o = row && options.find((x) => x.value === row.dataset.value); if (o) take(o); }}>
            {built}
            {!rows.length && <p className="pick-none">–</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function LiveFilters({ lists }: { lists: Lists }) {
  const t = useText(), only = useLive((s) => s.only), tagged = useLive((s) => s.tags.length > 0), choose = useLive((s) => s.choose);
  const vehicles = useApp((s) => s.vehicles), lang = useApp((s) => s.lang), nations = useNations(), flags = useFlags();
  const byId = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const typeName: Record<string, string | undefined> = { aircraft: t("aviation"), helicopter: t("helicopters"), tank: t("liveTanks"), ship: t("liveShips") };
  const any = { value: "", label: t("liveAny") }, set = (k: Key) => (v: string) => choose(k, v);
  const nationName = (id: string) => nations[id] ?? lists.vehicleCountry.find((c) => c.value === id)?.name;

  const countries = offered(lists, only, "vehicleCountry").sort((a, b) => place(NATIONS, a.value) - place(NATIONS, b.value)).map((c) => ({ value: c.value, label: nationName(c.value)!, count: c.count, icon: flags[c.value] }));
  const listed = [...lists.vehicleType].sort((a, b) => place(TYPES, a.value) - place(TYPES, b.value));
  const types: Option[] = [
    ...(tagged ? [] : [{ value: "", label: t("liveAir"), count: listed.reduce((n, c) => n + (c.value === "aircraft" || c.value === "helicopter" ? c.count : 0), 0) }]),
    ...listed.map((c) => ({ value: c.value, label: typeName[c.value] ?? c.name, count: c.count })),
    { value: "all", label: t("everything") },
  ];
  // The app has no words of its own for the classes.
  const classes = offered(lists, only, "vehicleClass", tagged).map((c) => ({ value: c.value, label: c.name, count: c.count, group: typeName[c.dep?.vehicleType?.[0] ?? ""] }));
  // The app's own names where it knows the vehicle, by nation and then by name.
  const models = useMemo(() => offered(lists, only, "vehicle", tagged).map((c) => {
    const v = byId.get(c.value), nation = c.dep?.vehicleCountry?.[0] ?? "";
    return { value: c.value, label: v?.name ?? c.name, count: c.count, nation, group: nationName(nation), words: [v?.name ?? "", v?.short ?? "", c.name, c.value] };
  }).sort((a, b) => place(NATIONS, a.nation) - place(NATIONS, b.nation) || a.label.localeCompare(b.label, lang, { numeric: true })), [lists, only, tagged, byId, nations, lang]);

  return (
    <div className="live-filters">
      <Pick name={t("liveNation")} value={only.vehicleCountry} options={[any, ...countries]} onChange={set("vehicleCountry")} />
      <Pick name={t("liveType")} value={typeShown(only, tagged)} options={types} always onChange={set("vehicleType")} />
      <Pick name={t("liveClass")} value={only.vehicleClass} options={[any, ...classes]} onChange={set("vehicleClass")} />
      <Pick name={t("liveModel")} value={only.vehicle} options={[any, ...models]} search={t("liveFind")} onChange={set("vehicle")} />
      {Object.keys(narrowing(only)).length > 0 && (
        <button type="button" className="quiet clear-filters" onClick={(e) => {
          // The button goes away, so the keyboard is left on the first filter.
          e.currentTarget.parentElement?.querySelector("button")?.focus();
          void useLive.getState().find({ only: { ...NONE, vehicleType: only.vehicleType === "all" ? "all" : "" } });
        }}>{t("liveClear")}</button>
      )}
    </div>
  );
}
