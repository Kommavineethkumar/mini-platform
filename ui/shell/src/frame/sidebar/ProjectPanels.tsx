// The pop-ups of Projects (Projects.tsx; docs/design/projects.md): what to do with a project, which projects a row is in, and
// adding things and apps to the one that is open. All are the kit's Popover.
import { useState } from "preact/hooks";
import { AppIcon, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { api } from "../../api/client";
import { categoryIcon, launcherApps } from "../../state/launcher";
import { labProjects } from "../../state/labSignals";
import { canHold, holds, PROJECT_COLORS, projectColor } from "../../state/projects";
import { addToProject, currentProject, deleteProjectWithUndo, editProject, enterProject, newProject, openTeamSpace, projectPick, projects, removeRow, renamingProject, toggleProjectApp } from "../../state/projectsStore";
import { appName, entries } from "../../state/sidebar";
import { colorOf, keyOf, timeOf, type SbEntry } from "../../state/sidebarModel";
import { ProjectTile } from "./Projects";
import { EntryIcon } from "./rows";
import { MORE_LABEL, useMoreFold } from "../menuFold";

export interface PanelAt { id: string; x: number; y: number }

const colorName = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);
/** A project's own menu: rename, what it is for, its colour, the team's space, delete. */
export function ProjectMenu({ at, onClose, onAbout }: { at: PanelAt; onClose: () => void; onAbout?: () => void }) {
  const p = projects.value.find((x) => x.id === at.id);
  if (!p) return null;
  const run = (f: () => void) => () => { onClose(); f(); };
  const saved = p.items.length > 0 || p.apps.length > 0 || !!p.about || !p.team;
  return (
    <Popover x={at.x} y={at.y} width={224} onClose={onClose} label={p.name}>
      {!onAbout && <MenuItem icon="popout" onClick={run(() => enterProject(p.id))}>Open</MenuItem>}
      {!p.team && <MenuItem icon="edit" onClick={run(() => { if (currentProject.peek()?.id !== p.id) enterProject(p.id); renamingProject.value = p.id; })}>Rename…</MenuItem>}
      {onAbout && <MenuItem icon="note" onClick={run(onAbout)}>{p.about ? "Edit what it's for…" : "Say what it's for…"}</MenuItem>}
      {p.team && <MenuItem icon="flag" sub="Its board, milestones and people" onClick={run(() => openTeamSpace(p))}>Open the team's space</MenuItem>}
      <MenuSep />
      <fieldset class="pj-colors" aria-label="Colour">
        {PROJECT_COLORS.map((c) => (
          <button key={c} type="button" role="menuitemradio" aria-checked={projectColor(p) === colorOf("", c)} aria-label={colorName(c)} title={colorName(c)} style={{ "--pj": colorOf("", c) }} onClick={() => editProject(p.id, { color: c })} />
        ))}
      </fieldset>
      {saved && <><MenuSep /><MenuItem icon="trash" danger onClick={run(() => deleteProjectWithUndo(p.id))}>{p.team ? "Empty my side of it" : "Delete project"}</MenuItem></>}
    </Popover>
  );
}

/** Projects listed before "More…". */
const PICK_SHOWN = 8;

/** Which projects these rows are in: a press puts them in, or takes them out of one they are in. Mounted once, in FrameOverlays. */
export function ProjectPickMount() {
  const at = projectPick.value;
  return at && labProjects.value ? <ProjectPick key={`${at.x}:${at.y}`} {...at} /> : null;
}
function ProjectPick({ rows, x, y }: { rows: readonly SbEntry[]; x: number; y: number }) {
  const [more, showMore] = useMoreFold();
  const close = () => { projectPick.value = null; };
  const list = projects.value;
  const can = rows.filter(canHold);
  const what = rows.length === 1 ? rows[0]?.title : `${rows.length} tabs`;
  return (
    <Popover x={x} y={y} width={244} onClose={close} label={`Projects for ${what}`}>
      <div class="sb-mh">{can.length ? "Add to project" : "This can't go in a project"}</div>
      {!can.length && <p class="pj-cant">{rows.some((e) => e.kind === "tab") ? "Private and empty tabs are left out." : "It is hidden, or it is part of a chat."}</p>}
      {can.length > 0 && (more ? list : list.slice(0, PICK_SHOWN)).map((p) => {
        const inside = can.every((e) => holds(p, e));
        return <MenuItem key={p.id} check={inside} onClick={() => { close(); if (inside) for (const e of can) removeRow(p.id, e); else addToProject(p.id, can); }}><span class="pj-mi"><ProjectTile p={p} size={14} />{p.name}</span></MenuItem>;
      })}
      {can.length > 0 && !more && list.length > PICK_SHOWN && <MenuItem icon="more" onClick={showMore}>{MORE_LABEL}</MenuItem>}
      {can.length > 0 && list.length > 0 && <MenuSep />}
      {can.length > 0 && <MenuItem icon="plus" onClick={() => { close(); newProject(can, { enter: true, rename: true }); }}>New project</MenuItem>}
    </Popover>
  );
}

const ADD_ROWS = 30;
const ADD_APPS = 6;

/** Add what is open, and apps, to a project. It stays open, so several can be added one after another. */
export function AddThings({ at, onClose }: { at: PanelAt; onClose: () => void }) {
  const [q, setQ] = useState("");
  const p = projects.value.find((x) => x.id === at.id);
  // The order is the one on opening: a row that was added stays where it is, with its mark.
  const [order] = useState(() => [...entries.peek()].filter((e) => canHold(e)).sort((a, b) => Number(!!b.selected) - Number(!!a.selected) || (timeOf(b) ?? 0) - (timeOf(a) ?? 0)).map(keyOf));
  if (!p) return null;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const now = new Map(entries.value.map((e) => [keyOf(e), e] as const));
  const rows = order.flatMap((k) => now.get(k) ?? []).filter((e) => hit(`${e.title} ${e.url ?? ""} ${appName(e.appId)}`)).slice(0, ADD_ROWS);
  const apps = launcherApps.value.filter((a) => hit(a.manifest.name)).slice(0, words.length ? ADD_ROWS : ADD_APPS);
  return (
    <Popover x={at.x} y={at.y} width={288} onClose={onClose} label={`Add to ${p.name}`} role="dialog">
      <div class="pj-find"><Icon name="search" size={13} /><input type="text" placeholder="Find something open, or an app" aria-label={`Find something to add to ${p.name}`} value={q} onInput={(e) => setQ(e.currentTarget.value)} /></div>
      <div class="pj-pickl">
        {rows.length > 0 && <div class="sb-mh">Open and recent</div>}
        {rows.map((e) => {
          const on = holds(p, e);
          return (
            <button key={keyOf(e)} type="button" class="pj-pick" aria-pressed={on} title={e.title} onClick={() => { if (on) removeRow(p.id, e); else addToProject(p.id, [e], { quiet: true }); }}>
              <EntryIcon e={e} /><span class="t">{e.title}</span>{on && <Icon name="check" size={13} />}
            </button>
          );
        })}
        {apps.length > 0 && <div class="sb-mh">Apps</div>}
        {apps.map((a) => {
          const on = p.apps.includes(a.id);
          return (
            <button key={a.id} type="button" class="pj-pick" aria-pressed={on} onClick={() => toggleProjectApp(p.id, a.id)}>
              <AppIcon src={api.iconUrl(a.id)} size={16} fallback={categoryIcon(a)} /><span class="t">{a.manifest.name}</span>{on && <Icon name="check" size={13} />}
            </button>
          );
        })}
        {!rows.length && !apps.length && <p class="pj-cant">Nothing open matches that.</p>}
      </div>
    </Popover>
  );
}
