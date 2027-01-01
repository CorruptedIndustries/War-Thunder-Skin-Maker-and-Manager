import { useEffect, useRef, useState } from "react";
import { snowy } from "../engine/airfield.ts";
import { Stage } from "../engine/stage.ts";
import type { Decal, Layer } from "../engine/types.ts";
import { useApp } from "../state.ts";
import { addImage } from "./actions.ts";

/** The one 3D view. Screens ask for it through the store; it never unmounts. */
export let stage: Stage | null = null;

export function StageHost() {
  const host = useRef<HTMLDivElement>(null);
  const screen = useApp((s) => s.screen), [first, setFirst] = useState(true);
  const loadKey = useApp((s) => (s.screen === "editor" ? s.loadKey : s.viewing?.key ?? ""));
  const progress = useApp((s) => s.progress), look = useApp((s) => s.look), named = useApp((s) => s.named), wheels = useApp((s) => s.wheels), turning = useApp((s) => s.turning), racked = useApp((s) => s.racked), winter = useApp((s) => s.winter) ?? snowy();

  useEffect(() => {
    let before: Layer[] | null = null;
    const app = useApp;
    const st = new Stage(host.current!, {
      layer: () => app.getState().paintLayer(),
      stroke: (layer, s) => app.getState().addStroke(layer, s),
      select: (id) => app.setState({ selected: id }),
      moveDecal: (id, change: Partial<Decal>, done) => {
        const s = app.getState();
        if (!done) { before ??= s.project!.layers; s.patch(id, change, true); }
        else if (before) { s.settle(before); before = null; }
      },
      color: (hex) => app.setState((s) => ({ brush: { ...s.brush, color: hex }, tool: "brush" })),
      radius: (radius) => app.setState((s) => ({ brush: { ...s.brush, radius } })),
      parts: (parts) => app.setState({ parts, flat: st.flatPart }),
      progress: (done, of) => app.setState({ progress: done < of ? { done, of } : null }),
      facts: (facts, outline) => app.setState({ facts, outline }),
      menu: (id, x, y) => app.setState({ menu: { id, x, y } }),
      seated: (on) => app.setState({ seat: on ? "in" : "" }),
      shared: (shared) => { if (app.getState().shared !== shared) app.setState({ shared }); },
    });
    stage = st;
    if (import.meta.env.DEV) Object.assign(window, { stage: st, app });
    st.setWinter(app.getState().winter ?? snowy());
    st.light(app.getState().lighting);
    st.setSetting(app.getState().look);
    st.setWheels(app.getState().wheels);
    const sync = (s: ReturnType<typeof app.getState>) => {
      const editing = s.screen === "editor";
      st.tool = editing ? s.tool : "move";
      st.brush = s.brush;
      st.selected = editing ? s.selected : null;
      if (editing && s.project) st.setLayers(s.project.layers);
    };
    sync(app.getState());
    const off = app.subscribe((s, was) => {
      sync(s);
      if (s.mode !== was.mode || (s.screen === "editor") !== (was.screen === "editor")) st.setMode(s.screen === "editor" ? s.mode : "3d");
      if (s.lighting !== was.lighting) st.light(s.lighting);
      if (s.selected !== was.selected || s.tool !== was.tool) st.touch();
    });
    return () => { off(); st.destroy(); stage = null; };
  }, []);

  useEffect(() => { stage?.setSetting(look); }, [look]);
  useEffect(() => { stage?.setWheels(wheels); }, [wheels]);
  const opened = useRef(false);
  useEffect(() => { if (opened.current) stage?.setWinter(winter); opened.current = true; }, [winter]);
  // Nothing turns under the brush.
  useEffect(() => { stage?.setTurning(turning && screen !== "editor"); }, [turning, screen]);
  useEffect(() => { const s = useApp.getState(); stage?.setName(named && s.screen !== "editor" && s.viewing ? s.viewing.name : ""); }, [named, loadKey, screen, look]);
  // In the game's look the scene fills the window and panels lie on top of it.
  useEffect(() => {
    const fit = () => {
      const over = look === "game" && screen !== "editor";
      const shelf = screen === "library" ? document.querySelector(".shelf")?.getBoundingClientRect().right ?? 460 : 460;
      stage?.setInsets(over ? (screen === "planes" ? { left: 250, right: racked ? (document.querySelector(".rack")?.clientWidth ?? 330) : 0, top: 96, bottom: 190 } : { left: shelf, right: 0, top: 110, bottom: 96 }) : { left: 0, right: 0, top: 0, bottom: look === "house" && screen === "planes" ? 210 : 0 });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [look, screen, racked]);

  useEffect(() => {
    const s = useApp.getState();
    const what = s.screen === "editor" ? s.project : s.viewing && { ...s.viewing, layers: [] };
    stage?.pause(!what);
    stage?.setCalm(s.screen === "editor");
    if (what) void stage?.load(what, { preview: s.screen !== "editor" }).catch(s.fail).finally(() => setFirst(false));
  }, [loadKey, screen === "editor", look]);

  return (
    <div className="stage" data-screen={screen} data-empty={!loadKey} data-first={first || undefined} ref={host}
      onDragOver={(e) => screen === "editor" && e.preventDefault()}
      onDrop={(e) => { if (screen !== "editor") return; e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void addImage(f, e); }}>
      {progress && <div className="stage-progress" style={{ "--at": `${(progress.done / progress.of) * 100}%` } as React.CSSProperties}><i /></div>}
    </div>
  );
}
