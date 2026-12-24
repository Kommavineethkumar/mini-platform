// The project's tray (Labs: Projects): at the workspace's top folder, the files and folders of the project the person is in lie
// together above the list, wherever they are kept, as papers with a corner folded in the project's colour. A press opens one as a
// row does, and the tray stays, so going between a project's papers is one press each. It is no part of the list: the arrows, the
// picking and the filter go by the rows alone. Coming into a project moves nothing else.
import { Icon, inProjectLabel, useProjectHere } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { fileIcon, fileTone } from "../core";
import { parentPath } from "../policy";
import { byFolder, goneFrom, papersOf, TRAY_SHOWN, type Paper } from "./tray";
import "./tray.css";

export interface TrayProps {
  workspace: string | undefined;
  /** The top folder as it is on screen, or undefined while it is being read. */
  home: readonly { path: string }[] | undefined;
  selection: string | null;
  onOpen: (path: string, kind: "file" | "folder") => void;
}

export function ProjectTray(props: TrayProps) {
  const project = useProjectHere();
  const papers = papersOf(project);
  // Another project starts folded.
  return project && papers.length ? <Tray key={project.name} {...props} label={inProjectLabel(project)} color={project.color} papers={papers} /> : null;
}

/** What is gone from the folders the papers are in: looked up once they show, a folder at a time, with nothing waiting for it. */
function useGone(paths: readonly string[], workspace: string | undefined, home: TrayProps["home"]): (path: string) => boolean {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const key = JSON.stringify([workspace, paths]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const out = new Set<string>();
      for (const [folder, inside] of byFolder(paths)) {
        for (const p of await goneFrom(folder, inside, api.list)) out.add(p);
        if (!live) return;
      }
      setGone(out);
    })();
    return () => { live = false; };
  }, [key]);
  return (path) => parentPath(path) ? gone.has(path) : !!home && !home.some((e) => e.path === path);
}

function Tray({ workspace, home, selection, onOpen, label, color, papers }: TrayProps & { label: string; color: string; papers: readonly Paper[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? papers : papers.slice(0, TRAY_SHOWN);
  const gone = useGone(shown.map((p) => p.path), workspace, home);
  return (
    <nav class="ptray" aria-label={label} style={color ? { "--ptray": color } : undefined} data-mini-region="file-column/project" data-mini-region-label="Project files">
      <div class="ptray-head">
        <h2>{label}</h2>
        {papers.length > TRAY_SHOWN && <button type="button" class="ptray-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${papers.length}`}</button>}
      </div>
      <ul>
        {shown.map((p) => {
          const name = p.path.slice(p.path.lastIndexOf("/") + 1), entry = { kind: p.kind === "folder" ? "dir" : "file", name };
          const lost = gone(p.path), where = lost ? "Moved or deleted" : p.own ? p.path : parentPath(p.path);
          return (
            <li key={p.path}>
              <button type="button" class={`ptray-paper${lost ? " lost" : ""}`} title={p.path} aria-current={selection === p.path ? "true" : undefined} onClick={() => onOpen(p.path, p.kind)}>
                <span class={`ficon tone-${fileTone(entry)}`} aria-hidden="true"><Icon name={fileIcon(entry)} size={14} /></span>
                <span class="ptray-words"><span class="ptray-name">{p.own ? "Project folder" : name}</span>{where && <span class="ptray-where">{where}</span>}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
