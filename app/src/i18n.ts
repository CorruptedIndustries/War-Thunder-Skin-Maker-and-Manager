import { useCallback } from "react";
import { text, type Key } from "./languages.ts";
import { useApp } from "./state.ts";

export function useText() {
  const lang = useApp((s) => s.lang);
  return useCallback((k: Key) => text(lang, k), [lang]);
}
export const say = (k: Key) => text(useApp.getState().lang, k);
export type { Key };
