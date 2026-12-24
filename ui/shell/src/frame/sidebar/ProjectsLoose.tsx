// What is in no project (labs.projects; docs/design/projects.md): a row under the projects, and the place it opens. There the sidebar is
// only the rows no project has, by app, with the projects above them as places to drop on, so loose things are sorted without going
// back and forth. A row that is put in a project leaves this list; nothing is closed or moved.
import type { ComponentChildren } from "preact";
import { Icon } from "@mini/kit";
import { labProjects } from "../../state/labSignals";
import { addToProject, enterLoose, enterProject, inLoose, leaveProject, looseRows, newProject, projects } from "../../state/projectsStore";
import { appName } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { activeLabel } from "../../state/store";
import { sbDragAll } from "./dnd";
import { dropProps, ProjectTile } from "./Projects";
import { EntryRow, type MenuAt, SectionHead, useOpen } from "./rows";

const LooseTile = ({ size }: { size: number }) => <span class="pj-loose-tile" aria-hidden="true" style={{ "--pj-size": `${size}px` }} />;

/** The row under the projects. It stays with none left to sort, so the place does not come and go. */
export function LooseRow() {
  const n = looseRows.value.length;
  return (
    <div class="sb-item pj-row pj-loose">
      <button type="button" class="sb-r" aria-label={`Not in a project, ${n === 1 ? "1 item" : `${n} items`}`} title="What is in no project" onClick={() => {
        enterLoose();
        requestAnimationFrame(() => document.querySelector<HTMLElement>(".pj-head .pj-back")?.focus({ preventScroll: true }));
      }}>
        <LooseTile size={18} /><span class="t">Not in a project</span><span class="sb-right"><span class="sb-meta num" aria-hidden="true">{n}</span></span>
      </button>
    </div>
  );
}

export function LooseHead() {
  const list = projects.value, dragging = sbDragAll.value.length > 0;
  const back = () => { leaveProject(); requestAnimationFrame(() => document.querySelector<HTMLElement>(".pj-loose .sb-r")?.focus({ preventScroll: true })); };
  return (
    <div class="pj-head pj-head-loose" data-mini-region="shell.sidebar.project" data-mini-region-label="Not in a project">
      <button type="button" class="pj-back" onClick={back}><Icon name="left" size={11} stroke={1.8} /><span class="t">Everything</span></button>
      <div class="pj-title"><LooseTile size={28} /><span class="pj-name pj-name-fixed">Not in a project</span></div>
      <section class="pj-sort" aria-label="Your projects" data-dragging={dragging ? "" : undefined}>
        {list.map((p) => (
          <button key={p.id} type="button" class="pj-chip" title={`Open ${p.name}`} {...dropProps(`project:${p.id}:sort`, p, (rows) => { addToProject(p.id, rows); })} onClick={() => enterProject(p.id)}><ProjectTile p={p} size={16} /><span class="t">{p.name}</span></button>
        ))}
        <button type="button" class="pj-chip" {...dropProps("project:new:sort", null, (rows) => { newProject(rows, { enter: true, rename: true }); })} onClick={() => { newProject([], { enter: true, rename: true }); }}><Icon name="plus" size={12} stroke={1.8} /><span class="t">New project</span></button>
      </section>
    </div>
  );
}

function LooseApp({ appId, rows, onMenu }: { appId: string; rows: readonly SbEntry[]; onMenu: (m: MenuAt) => void }) {
  const id = `pj:loose:${appId}`, isOpen = useOpen(id);
  return (
    <>
      <SectionHead id={id} title={appName(appId)} count={isOpen ? undefined : rows.length} />
      {isOpen && rows.map((e) => <EntryRow key={keyOf(e)} node={{ entry: e, children: [] }} onMenu={onMenu} sibs={`project:loose:${appId}`} />)}
    </>
  );
}

export function LooseList({ onMenu }: { onMenu: (m: MenuAt) => void }): ComponentChildren {
  const by = new Map<string, SbEntry[]>();
  for (const e of looseRows.value) { const l = by.get(e.appId); if (l) l.push(e); else by.set(e.appId, [e]); }
  return (
    <div class="pj-list">
      {[...by].map(([appId, rows]) => <LooseApp key={appId} appId={appId} rows={rows} onMenu={onMenu} />)}
      {by.size === 0 && <div class="pj-empty"><p class="lead">Everything is in a project.</p><p>What you open next in {activeLabel.value.workspace} shows here until you put it in one.</p></div>}
      {by.size > 0 && projects.value.length > 0 && <p class="pj-hint">Drag something onto a project above, or press P on it.</p>}
    </div>
  );
}

/** Whether the sidebar is this place now. */
export const looseShown = () => labProjects.value && inLoose.value;
