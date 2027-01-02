import { call, desktop } from "../api.ts";
import { say, useText } from "../i18n.ts";
import { snowy } from "../engine/airfield.ts";
import { keep, useApp } from "../state.ts";
import { IconButton } from "./controls.tsx";
import { stage } from "./StageHost.tsx";

/** A picture of the aircraft as it stands, for a post or a folder. */
export async function savePicture(name: string) {
  const s = useApp.getState();
  try {
    const png = await stage?.picture(2560, 1440);
    if (!png) return;
    const { path } = await call<{ path: string }>("save_picture", { name }, png);
    s.set({ notice: { text: say("pictureSaved"), bad: false, path } });
  } catch (e) { s.fail(e); }
}
export const showFile = (path: string) => { if (desktop) void import("@tauri-apps/plugin-opener").then((o) => o.revealItemInDir(path)).catch(useApp.getState().fail); };

const LIGHTS = ["studio", "day", "dusk"] as const;

/** Switches for how the aircraft is shown. */
export function ViewTools({ name, bare, tank }: { name: string; /** It has no wheels to fold. */ tank?: boolean; /** Without the name and the light, where a screen has its own. */ bare?: boolean }) {
  // Where typing starts a search, letters are not shortcuts.
  const key = (k: string) => (bare ? undefined : k);
  const t = useText(), named = useApp((s) => s.named), wheels = useApp((s) => s.wheels), turning = useApp((s) => s.turning), light = useApp((s) => s.lighting), winter = useApp((s) => s.winter) ?? snowy(), show = useApp((s) => s.show);
  return (
    <div className="view-tools" role="toolbar" aria-label={t("view")}>
      {!bare && <IconButton icon="name" label={t("named")} keys="N" on={named} onClick={() => show({ named: !named })} />}
      {!tank && <IconButton icon="wheels" label={t("wheels")} keys={key("W")} on={wheels} onClick={() => show({ wheels: !wheels })} />}
      <IconButton icon="turning" label={t("turning")} keys={key("T")} on={turning} onClick={() => show({ turning: !turning })} />
      {!bare && <IconButton icon="light" label={`${t("light")}: ${t(light)}`} keys="L" onClick={() => useApp.getState().setLight(LIGHTS[(LIGHTS.indexOf(light) + 1) % 3])} />}
      {bare && <IconButton icon="snow" label={t("winter")} on={winter} onClick={() => { useApp.setState({ winter: !winter }); keep("winter", !winter); }} />}
      <IconButton icon="camera" label={t("picture")} keys={key("P")} onClick={() => void savePicture(name)} />
    </div>
  );
}

/** The same by key. Returns whether the key was one of them. */
export function viewKey(e: KeyboardEvent, name: string) {
  const s = useApp.getState(), k = e.key.toLowerCase();
  if (k === "n") s.show({ named: !s.named });
  else if (k === "w") s.show({ wheels: !s.wheels });
  else if (k === "t") s.show({ turning: !s.turning });
  else if (k === "l") s.setLight(LIGHTS[(LIGHTS.indexOf(s.lighting) + 1) % 3]);
  else if (k === "p") void savePicture(name);
  else return false;
  e.preventDefault();
  return true;
}
