/** What an aircraft wears: decided in one place, so that every screen shows the same. */
import type { Skin } from "./api.ts";

/** By vehicle id, the skin the game has selected: its id, or nothing for the standard paint. */
export type Chosen = Record<string, string>;
/** What was picked in this app, and what the game had at that moment. `skin` is empty for the standard paint. */
export type Pick = { skin: string; game: string | null };
export type Worn = { skin: Skin | null; why: "picked" | "game" | "newest" | "standard" };

export const skinsOf = (skins: Skin[] | null, vehicle: string) => (skins ?? []).filter((s) => s.vehicles.includes(vehicle)).sort((a, b) => b.modified - a.modified || a.id.localeCompare(b.id));

/**
 * What was picked here, until the game's own choice changes: whoever goes to the game and takes another skin there
 * wants to see that one. Then the game's choice. An aircraft the game has never been asked about wears the newest skin
 * made for it, because skins are what somebody opens this app for.
 */
export function wornBy(vehicle: string, skins: Skin[] | null, chosen: Chosen, picks: Record<string, Pick>): Worn {
  const own = skinsOf(skins, vehicle), find = (id: string) => own.find((s) => s.id.toLowerCase() === id.toLowerCase()), game = chosen[vehicle] ?? null, pick = picks[vehicle];
  if (pick && pick.game === game) {
    if (!pick.skin) return { skin: null, why: "picked" };
    const skin = find(pick.skin);
    if (skin) return { skin, why: "picked" };
  }
  if (game === "") return { skin: null, why: "game" };
  const skin = game ? find(game) : undefined;
  if (skin) return { skin, why: "game" };
  return own.length ? { skin: own[0], why: "newest" } : { skin: null, why: "standard" };
}

/** Folder names as people write them: plus signs and underscores from downloads become spaces. */
/** The upper half of the old DOS alphabet, in its order. */
const DOS = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";
/** Many unpackers take the Chinese in a zip for that alphabet, which turns a name into lines and blocks. Read back the other way it is a name again. */
export function unscramble(name: string) {
  if (!/[\u2500-\u259f]/.test(name)) return name;
  const bytes: number[] = [];
  for (const c of name) { const n = c.charCodeAt(0), at = n < 128 ? n : DOS.indexOf(c) + 128; if (n >= 128 && at < 128) return name; bytes.push(at); }
  try { return new TextDecoder("gbk", { fatal: true }).decode(new Uint8Array(bytes)); } catch { return name; }
}
export const pretty = (name: string) => unscramble(name).replace(/[+_]+/g, " ").replace(/\s+/g, " ").trim() || name;
