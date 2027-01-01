import { useEffect, useLayoutEffect } from "react";
import { call, desktop } from "../api.ts";
import { useText } from "../i18n.ts";
import { LANGUAGES } from "../languages.ts";
import { HOUSE, useApp, type Screen } from "../state.ts";
import { Icon, Mark } from "./icons.tsx";
import { HangarScreen } from "./HangarScreen.tsx";
import { LiveScreen } from "./Live.tsx";
import { Editor } from "./Editor.tsx";
import { Library } from "./Library.tsx";
import { Planes } from "./Planes.tsx";
import { Projects } from "./Projects.tsx";
import { Select } from "./controls.tsx";
import { StageHost } from "./StageHost.tsx";
import { showFile } from "./View.tsx";

function Setup() {
  const t = useText(), status = useApp((s) => s.status)!;
  const use = async (path: string) => {
    try { await call("set_game", { path }); await useApp.getState().start(); } catch (e) { useApp.getState().fail(e); }
  };
  const choose = async () => {
    if (!desktop) return void use(prompt("War Thunder folder") ?? "");
    const { open } = await import("@tauri-apps/plugin-dialog");
    const dir = await open({ directory: true });
    if (dir) void use(dir);
  };
  return (
    <main className="setup">
      <h1>{t("chooseGame")}</h1>
      <p>{t("chooseGameBody")}</p>
      {status.found.map((p) => <button key={p} type="button" className="found" onClick={() => void use(p)}><span className="mono">{p}</span><b>{t("useThis")}</b></button>)}
      <button type="button" className="primary" onClick={() => void choose()}>{t("chooseFolder")}</button>
    </main>
  );
}

function Notice() {
  const notice = useApp((s) => s.notice), t = useText();
  useEffect(() => {
    if (!notice || notice.bad) return;
    const id = setTimeout(() => useApp.setState({ notice: null }), notice.path ? 9000 : 4500);
    return () => clearTimeout(id);
  }, [notice]);
  if (!notice) return null;
  return (
    <div className="notice" role={notice.bad ? "alert" : "status"} data-bad={notice.bad}>
      <span>{notice.text}</span>
      {notice.path && (desktop ? <button type="button" className="notice-act" onClick={() => showFile(notice.path!)}>{t("showIt")}</button> : <span className="mono">{notice.path}</span>)}
      <button type="button" aria-label={t("close")} onClick={() => useApp.setState({ notice: null })}><Icon name="close" size={14} /></button>
    </div>
  );
}

export function App() {
  const { screen, status, set } = useApp(), t = useText();
  const lang = useApp((s) => s.lang), look = useApp((s) => s.look), ready = useApp((s) => s.vehicles.length > 0);
  useEffect(() => { document.documentElement.lang = lang; localStorage.setItem("hangar.lang", lang); void useApp.getState().start(); }, [lang]);
  useLayoutEffect(() => { document.documentElement.dataset.look = look; localStorage.setItem("hangar.look", look); }, [look]);
  // Back from the game, where another skin may have been taken or added.
  useEffect(() => { let last = Date.now(); const back = () => { if (Date.now() - last < 3000 || !useApp.getState().status?.game) return; last = Date.now(); void useApp.getState().refreshSkins(); }; window.addEventListener("focus", back); return () => window.removeEventListener("focus", back); }, []);
  const go = (to: Screen) => {
    if (to === "projects") void useApp.getState().refreshProjects();
    // The library opens on the skin that is on the aircraft, and the aircraft keeps it on the way back.
    if (to === "library") void useApp.getState().refreshSkins();
    const same = (s: Screen) => s === "library" || s === "planes";
    set(same(to) && same(screen) ? { screen: to } : { screen: to, viewing: null });
  };
  const setup = status && !status.game;
  return (
    <div className="app" data-screen={screen}>
      <StageHost />
      {screen !== "editor" && (
        <header className="top">
          <div className="brand"><Mark /><div><b>War Thunder</b><span className="by">Skin Maker and Manager</span></div></div>
          {!setup && <nav>{(["planes", "projects", "library", "live"] as const).map((s) => <button key={s} type="button" aria-current={screen === s ? "page" : undefined} onClick={() => go(s)}>{t(s)}</button>)}</nav>}
          {HOUSE && <button type="button" className="quiet look" onClick={() => useApp.getState().setLook(look === "game" ? "house" : "game")}>{t(look === "game" ? "lookHouse" : "lookGame")}</button>}
          <Select label={t("language")} value={lang} onChange={(lang) => set({ lang })} options={LANGUAGES.map((l) => ({ value: l.id, label: l.name }))} />
        </header>
      )}
      {setup ? <Setup /> : !ready ? <main className="waiting"><p>{t("loadingGame")}</p><div className="hazard" /></main>
        : screen === "planes" ? (look === "game" ? <HangarScreen /> : <Planes />) : screen === "live" ? <LiveScreen /> : screen === "projects" ? <Projects /> : screen === "library" ? <Library /> : <Editor />}
      <Notice />
    </div>
  );
}
