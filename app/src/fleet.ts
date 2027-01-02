/** Things several screens know about vehicles: nations, ranks and pictures. */
import { useEffect, useMemo, useState } from "react";
import { bytes, call, type Vehicle } from "./api.ts";
import { useText } from "./i18n.ts";

/** In the order of the game's menus. */
export const NATIONS = ["usa", "germany", "ussr", "britain", "japan", "china", "italy", "france", "sweden", "israel"] as const;
export function useNations(): Record<string, string> {
  const t = useText();
  return useMemo(() => Object.fromEntries(NATIONS.map((n) => [n, t(`nation_${n}`)])), [t]);
}
/** The branches of the game's tree that can be painted here, with the word for each. */
export const KINDS = [["aviation", "aviation"], ["helicopters", "helicopters"], ["army", "liveTanks"]] as const;
/** Everything on tracks and wheels: painted over a camouflage, without a cockpit or wheels to fold. */
export const isTank = (v: Vehicle | null | undefined) => v?.kind === "army";
export const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
export const rating = (v: number) => v.toFixed(1);

// ---- pictures ------------------------------------------------------------------------------------------------------

/** One image holds every picture of a nation; each has a fixed cell in it. */
export const CELL = [184, 68] as const;
const ACROSS = 16;
export type Sheet = { url: string; at: Map<string, number> };
const sheets = new Map<string, Promise<Sheet | null>>();

export function useSheet(list: Vehicle[]): Sheet | null {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const ids = [...new Set(list.flatMap((v) => (v.pictured ? [v.id, ...(v.group ? [v.group] : [])] : [])))], key = ids.join();
  useEffect(() => {
    if (!ids.length) return;
    let on = true, got = sheets.get(key);
    if (!got) sheets.set(key, (got = bytes("pictures", { ids }).then((b) => ({ url: URL.createObjectURL(new Blob([b], { type: "image/png" })), at: new Map(ids.map((id, i) => [id, i])) })).catch(() => null)));
    void got.then((s) => { if (on) setSheet(s); });
    return () => { on = false; };
  }, [key]);
  return sheet;
}
export function pictureOf(sheet: Sheet | null, id: string): React.CSSProperties | undefined {
  const i = sheet?.at.get(id);
  return i === undefined ? undefined : { backgroundImage: `url(${sheet!.url})`, backgroundPosition: `${-(i % ACROSS) * CELL[0]}px ${-Math.floor(i / ACROSS) * CELL[1]}px` };
}

let flags: Promise<Record<string, string>> | null = null;
/** Flags as image addresses. Without them (an unusual install) the names stand alone. */
export function useFlags() {
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => {
    let on = true;
    flags ??= call<Record<string, string>>("flags").then((r) => Object.fromEntries(Object.entries(r).map(([k, svg]) => [k, URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }))]))).catch(() => ({}));
    void flags.then((r) => { if (on) setF(r); });
    return () => { on = false; };
  }, []);
  return f;
}
