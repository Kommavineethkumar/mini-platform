// The pop-ups of Projects (Projects.tsx; docs/design/projects.md): what to do with a project, which projects a row is in, and
// adding things and apps to the one that is open. All are the kit's Popover.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import { api } from "../../api/client";
import { categoryIcon, launcherApps } from "../../state/launcher";
import { labProjectEvents, labProjects } from "../../state/labSignals";
import { searchWorkspace, type CrossHit } from "../../state/crossSearch";
import { byId, canHold, hasItem, holds, itemKey, placeKey, PROJECT_COLORS, projectColor } from "../../state/projects";
import { setAsk } from "../../state/mySetsStore";
import { canMakeProjectWidgets } from "../../state/projectWidgetsStore";
import { FIND_KINDS, fileWords, itemsOfHits, pathOf } from "../../state/projectSearch";
import { addFound, addToProject, currentProject, deleteProjectWithUndo, editProject, enterProject, inProject, newProject, openEnvSheet, openTeamSpace, pairedWith, pairSheet, projectPick, projects, removeFromProject, removeRow, renamingProject, toggleProjectApp } from "../../state/projectsStore";
import { eventWords, FIND_KINDS, FIND_WITH_EVENTS, fileWords, itemsOfHits, pathOf } from "../../state/projectSearch";
import { addFound, addToProject, canCarryProject, carrySheet, currentProject, deleteProjectWithUndo, editProject, enterProject, newProject, openContents, onlyYou, openEnvSheet, openTeamSpace, pairedWith, pairSheet, projectPick, projects, removeFromProject, removeRow, renamingProject, toggleProjectApp } from "../../state/projectsStore";
import { appName, entries } from "../../state/sidebar";
import { activeContext } from "../../state/store";
import { colorOf, keyOf, timeOf, type SbEntry } from "../../state/sidebarModel";
import { MakeNew, makesFor } from "./ProjectMake";
import { ProjectTile } from "./Projects";
import { EntryIcon } from "./rows";
import { MORE_LABEL, useMoreFold } from "../menuFold";

export interface PanelAt { id: string; x: number; y: number }

const colorName = (c: string) => c.charAt(0).toUpperCase() + c.slice(1);
/** A project's own menu: rename, what it is for, its colour, the team's space, a copy for another workspace, delete. At most ten rows show at once. */
export function ProjectMenu({ at, onClose, onAbout, onAsk, pages }: { at: PanelAt; onClose: () => void; onAbout?: () => void; onAsk?: () => void; /** Its pages: how many are open and closed, and what to do with them all. */ pages?: { open: number; closed: number; putAway: () => void; bringBack: () => void } }) {
  const p = byId(projects.value, at.id);
  if (!p) return null;
  const run = (f: () => void) => () => { onClose(); f(); };
  const asks = pairedWith(p).length;
  const saved = p.items.length > 0 || p.apps.length > 0 || !!p.about || !p.team;
  return (
    <Popover x={at.x} y={at.y} width={224} onClose={onClose} label={p.name}>
      {!onAbout && <MenuItem icon="popout" onClick={run(() => enterProject(p.id))}>Open</MenuItem>}
      {!onAbout && <MenuItem icon="book" onClick={run(() => openContents(p.id))}>Contents</MenuItem>}
      {!p.team && <MenuItem icon="edit" onClick={run(() => { if (currentProject.peek()?.id !== p.id) enterProject(p.id); renamingProject.value = p.id; })}>Rename…</MenuItem>}
      {onAbout && <MenuItem icon="note" onClick={run(onAbout)}>{p.about ? "Edit what it's for…" : "Say what it's for…"}</MenuItem>}
      {p.team && <MenuItem icon="flag" sub="Board, milestones and people" onClick={run(() => openTeamSpace(p))}>Open the team's space</MenuItem>}
      {onAbout && <MenuItem icon="gear" onClick={run(() => openEnvSheet(p.id))}>Environment…</MenuItem>}
      {onAsk && <MenuItem icon="agent" sub="You see it before it is sent" onClick={run(onAsk)}>Ask the Agent about it…</MenuItem>}
      {canMakeProjectWidgets() && <MenuItem icon="grid" onClick={run(() => { setAsk.value = { kind: "project", project: placeKey(p) }; })}>Widgets for this project…</MenuItem>}
      {asks > 0 && <MenuItem icon="chat" onClick={run(() => { pairSheet.value = p.id; })}>{asks === 1 ? "Can ask 1 project…" : `Can ask ${asks} projects…`}</MenuItem>}
      {pages && pages.closed > 0 && <MenuItem icon="history" onClick={run(pages.bringBack)}>{pages.closed === 1 ? "Open its closed page" : `Open its ${pages.closed} closed pages`}</MenuItem>}
      {pages && pages.open > 0 && <MenuItem icon="x" sub={pages.open === 1 ? "It stays in the project" : "They stay in the project"} onClick={run(pages.putAway)}>{pages.open === 1 ? "Close its page" : `Close its ${pages.open} pages`}</MenuItem>}
      {saved && canCarryProject.value && <MenuItem icon="copy" onClick={run(() => { carrySheet.value = p.id; })}>Copy to another workspace…</MenuItem>}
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
  const what = rows.length === 1 ? rows[0]?.title : `${rows.length} ${rows.every((e) => e.kind === "tab") ? "tabs" : "items"}`;
  return (
    <Popover x={x} y={y} width={244} onClose={close} label={`Projects for ${what}`}>
      <div class="sb-mh">{can.length ? "Add to project" : "This can't go in a project"}</div>
      {!can.length && <p class="pj-cant">{rows.some((e) => e.kind === "tab") ? "Private and empty tabs are left out." : "It is hidden, or it is part of a chat."}</p>}
      {can.length > 0 && (more ? list : list.slice(0, PICK_SHOWN)).map((p) => {
        const inside = can.every((e) => inProject(p, e));
        return <MenuItem key={p.id} check={inside} onClick={() => { close(); if (inside) for (const e of can) removeRow(p.id, e); else addToProject(p.id, can); }}><span class="pj-mi"><ProjectTile p={p} size={14} /><span class="t">{p.name}</span></span></MenuItem>;
      })}
      {can.length > 0 && !more && list.length > PICK_SHOWN && <MenuItem icon="more" onClick={showMore}>{MORE_LABEL}</MenuItem>}
      {can.length > 0 && list.length > 0 && <MenuSep />}
      {can.length > 0 && <MenuItem icon="plus" onClick={() => { close(); newProject(can, { enter: true, rename: true }); }}>New project</MenuItem>}
    </Popover>
  );
}

const ADD_ROWS = 30;
const ADD_APPS = 6;

/** Things of the workspace that are not open, by words: notes, chats, files, tasks, bookmarks and pages visited, and events with their lab on. */
function useFound(q: string): { hits: CrossHit[]; busy: boolean } {
  const [found, setFound] = useState<{ q: string; hits: CrossHit[] }>({ q: "", hits: [] });
  const actions = useRef<Promise<ActionInfo[]> | null>(null);
  const query = q.trim(), kinds = labProjectEvents.value && onlyYou.value ? FIND_WITH_EVENTS : FIND_KINDS;
  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      actions.current ??= api.actions().catch(() => []);
      void actions.current.then((list) => searchWorkspace(query, list, api.invoke, activeContext.peek(), kinds)).then((r) => {
        if (live) setFound({ q: query, hits: r.hits });
      }).catch(() => { if (live) setFound({ q: query, hits: [] }); });
    }, 180);
    return () => { live = false; clearTimeout(t); };
  }, [query, kinds]);
  return query.length < 2 ? { hits: [], busy: false } : { hits: found.hits.filter((h) => kinds.has(h.kind)), busy: found.q !== query };
}

/** Add what is open, anything the workspace has, and apps, to a project. It stays open, so several can be added one after another. */
export function AddThings({ at, onClose }: { at: PanelAt; onClose: () => void }) {
  const [q, setQ] = useState("");
  const p = byId(projects.value, at.id);
  // The order is the one on opening: a row that was added stays where it is, with its mark.
  const [order] = useState(() => [...entries.peek()].filter((e) => canHold(e)).sort((a, b) => Number(!!b.selected) - Number(!!a.selected) || (timeOf(b) ?? 0) - (timeOf(a) ?? 0)).map(keyOf));
  if (!p) return null;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const now = new Map(entries.value.map((e) => [keyOf(e), e] as const));
  const rows = order.flatMap((k) => now.get(k) ?? []).filter((e) => hit(`${e.title} ${e.url ?? ""} ${appName(e.appId)}`)).slice(0, ADD_ROWS);
  const { hits, busy } = useFound(q);
  // One that is open is in the list above already, a file under whichever app has it open.
  const above = new Set(rows.map(pathOf).filter(Boolean));
  const closed = itemsOfHits(hits, p, Date.now(), activeContext.value ?? {}).filter((i) => !now.has(itemKey(i)) && !above.has(pathOf(i)) && !rows.some((e) => holds({ items: [i] }, e)));
  const apps = launcherApps.value.filter((a) => hit(a.manifest.name)).slice(0, words.length ? ADD_ROWS : ADD_APPS);
  const makes = makesFor(p).filter((m) => hit(`${m.label} ${m.app.manifest.name}`));
  return (
    <Popover x={at.x} y={at.y} width={288} onClose={onClose} label={`Add to ${p.name}`} role="dialog">
      <div class="pj-find"><Icon name="search" size={13} /><input type="text" placeholder="Find a page, note, file or app" aria-label={`Find something to add to ${p.name}`} value={q} onInput={(e) => setQ(e.currentTarget.value)} /></div>
      <div class="pj-pickl">
        {makes.length > 0 && <><div class="sb-mh">Make new</div><MakeNew p={p} makes={makes} onMake={onClose} /></>}
        {rows.length > 0 && <div class="sb-mh">Open and recent</div>}
        {rows.map((e) => {
          const on = inProject(p, e);
          return (
            <button key={keyOf(e)} type="button" class="pj-pick" aria-pressed={on} title={e.title} onClick={() => { if (on) removeRow(p.id, e); else addToProject(p.id, [e], { quiet: true }); }}>
              <EntryIcon e={e} /><span class="t">{e.title}</span>{on && <Icon name="check" size={13} />}
            </button>
          );
        })}
        {closed.length > 0 && <div class="sb-mh">Not open</div>}
        {closed.map((i) => {
          const on = hasItem(p, i), where = fileWords(i, appName) || eventWords(i, hits);
          return (
            <button key={itemKey(i)} type="button" class="pj-pick" aria-pressed={on} title={[i.title, i.url ?? where].filter(Boolean).join("\n")} onClick={() => { if (on) removeFromProject(p.id, new Set(p.items.filter((x) => hasItem({ items: [x] }, i)).map(itemKey))); else addFound(p.id, [i]); }}>
              <EntryIcon e={{ appId: i.appId, id: i.id, kind: i.kind, title: i.title }} /><span class="t">{i.title}</span>{where && <span class="pj-where">{where}</span>}{on && <Icon name="check" size={13} />}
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
        {!rows.length && !apps.length && !closed.length && !makes.length && <p class="pj-cant" role="status">{busy ? "Looking…" : "Nothing here has those words."}</p>}
      </div>
    </Popover>
  );
}
