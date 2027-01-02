/** One call for both transports: the desktop shell, and the loopback dev server used in a browser. */
import { invoke, isTauri } from "@tauri-apps/api/core";

export const desktop = isTauri();
const DEV = `http://127.0.0.1:${import.meta.env.VITE_HANGAR_PORT ?? 8517}/api/`;

async function send(name: string, args: object, body?: Uint8Array): Promise<ArrayBuffer | unknown> {
  if (desktop) {
    return invoke("call", body ?? new Uint8Array(), { headers: { "x-name": name, "x-args": encodeURIComponent(JSON.stringify(args)) } });
  }
  const r = await fetch(`${DEV}${name}?${encodeURIComponent(JSON.stringify(args))}`, { method: "POST", body: body as BodyInit | undefined });
  if (!r.ok) throw new Error(await r.text());
  return r.headers.get("content-type")?.includes("json") ? r.json() : r.arrayBuffer();
}

const problem = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

export async function call<T>(name: string, args: object = {}, body?: Uint8Array): Promise<T> {
  try {
    return (await send(name, args, body)) as T;
  } catch (e) {
    throw problem(e);
  }
}

export const bytes = (name: string, args: object = {}) => call<ArrayBuffer>(name, args);

export type Status = { game: string | null; found: string[]; version: string;
  /** A project that was open when the page went away. */
  resume: string | null };
export type Vehicle = {
  /** `file` is the id with the game's own capitals. */
  id: string; file: string; name: string; short: string; nation: string; kind: string; rank: number; model: string;
  /** Battle rating in arcade, realistic and simulator battles. */
  br: [number, number, number];
  special: "" | "premium" | "squadron" | "event";
  /** Its place in the game's tree; `spot` is a fixed place inside its rank. */
  column: number; order: number; group: string; group_name: string; spot: [number, number] | null; after: string; pictured: boolean;
};
export type Replace = { from: string; to: string;
  /** Set when the file does not take the texture's place but goes beside it, as the skins of tanks do. */
  slot?: string };
export type Skin = {
  id: string; name: string; bytes: number; modified: number; signature: string;
  vehicles: string[]; photo: string | null; ours: boolean; blocked: string | null;
  source: Source | null;
};
export type Source = { post: number; url: string; author: string };
export type Post = {
  id: number; url: string; title: string; text: string; tags: string[]; author: string; created: number; likes: number; downloads: number;
  pictures: { url: string; width: number; height: number }[]; file: string; link: string; bytes: number;
};
export type Contents = { vehicles: string[]; files: number; unpacked: number };
/** One thing a filter of WT Live can be set to; `dep` says with which choices of the other filters it is offered. */
export type Choice = { value: string; name: string; count: number; dep?: Partial<Record<string, string[]>> };
export type Lists = Record<"vehicleCountry" | "vehicleType" | "vehicleClass" | "vehicle", Choice[]>;
export type ProjectInfo = { id: string; title: string; vehicle: string; modified: number };
