import { useEffect, useState } from "react";
import { bytes, call, type ProjectInfo } from "../api.ts";
import { useText } from "../i18n.ts";
import { useApp } from "../state.ts";
import { IconButton } from "./controls.tsx";

function Card({ p }: { p: ProjectInfo }) {
  const t = useText(), vehicle = useApp((s) => s.vehicles.find((v) => v.id === p.vehicle));
  const [src, setSrc] = useState("");
  useEffect(() => {
    let url = "";
    bytes("project_preview", { id: p.id }).then((b) => setSrc((url = URL.createObjectURL(new Blob([b]))))).catch(() => {});
    return () => URL.revokeObjectURL(url);
  }, [p.id, p.modified]);
  return (
    <article className="card">
      <button type="button" className="card-open" aria-label={p.title} onClick={() => void useApp.getState().openProject(p.id)}>{src ? <img src={src} alt="" /> : <span className="card-blank" />}</button>
      <footer>
        <div><b>{p.title}</b><span>{vehicle?.name ?? p.vehicle}</span></div>
        <IconButton icon="trash" label={t("toBin")} onClick={() => void call("delete_project", { id: p.id }).then(useApp.getState().refreshProjects).catch(useApp.getState().fail)} />
      </footer>
    </article>
  );
}

export function Projects() {
  const t = useText(), list = useApp((s) => s.projects);
  if (!list) return null;
  return (
    <main className="projects">
      {list.length ? <div className="cards">{list.map((p) => <Card key={p.id} p={p} />)}</div> : (
        <div className="blank"><h1>{t("noProjects")}</h1><p>{t("noProjectsBody")}</p><button type="button" className="primary" onClick={() => useApp.setState({ screen: "planes" })}>{t("newSkin")}</button></div>
      )}
    </main>
  );
}
