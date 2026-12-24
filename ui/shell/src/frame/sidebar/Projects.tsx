// Projects in the sidebar (labs.projects; docs/design/projects.md). Three pieces, each a few lines of Sidebar.tsx:
//
// - `ProjectsShelf`: the workspace's projects, a row each, above the list. Under a row's name runs its band: a stretch per
//   app, as wide as that app's share of it. Rows dragged from the list drop on a project, or on the plus to start one.
// - `ProjectHead` and `ProjectList`: the project this window is in, in place of the list: its apps as one band, its things by
//   app whether or not they are open, and what the person has opened since that is not in it yet.
// - `ProjectsRail`: the projects opened last, as tiles in the icon rail.
//
// The store is state/projectsStore.ts. Nothing here closes, moves or shares a thing: a project only points.
import "./projects.css";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, reducedMotion } from "@mini/kit";
import { CARRY_MARK } from "@mini/types/projectPick";
import { sidebarCreateLabel } from "@mini/types";
import { api } from "../../api/client";
import { categoryIcon } from "../../state/launcher";
import { askingOf } from "../../state/askPulse";
import { AGENT_APP } from "../../state/labs";
import { labProjects } from "../../state/labSignals";
import { appsOf, canHold, holds, insideWords, itemKey, MAX_ABOUT, MAX_NAME, maskedTitle, appColor, heldBy, projectColor, shelvesOf, stripesOf, type Held, type Project } from "../../state/projects";
import {
  addToProject, currentProject, editProject, enterProject, expectMade, leaveProject, newProject, offeredRows, onlyYou, passOver, projectCarry, projectPick, projects, projectsLocked,
  removeFromProject, renamingProject, sharedKeys,
} from "../../state/projectsStore";
import { activeLabel, appById, focused, sidebarSheet } from "../../state/store";
import { appName, entries, folded, toggleFold } from "../../state/sidebar";
import { domainOf, keyOf, prettySite, type SbEntry } from "../../state/sidebarModel";
import { BROWSER_APP } from "../premendedPortal";
import { canCloseRow } from "./closeUndo";
import { sidebarCommand, sidebarCreate } from "./commands";
import { endDrag, leave, sbDragAll, sbDrop } from "./dnd";
import { shareMenuFor } from "./projectMenu";
import { TeamShelf } from "./ProjectShare";
import { AddThings, ProjectMenu, type PanelAt } from "./ProjectPanels";
import { closeRows } from "./pickedActs";
import { openItem, openPages, pagesOf, showApp } from "./projectPages";
import { EnvironmentLine } from "./ProjectEnvironment";
import { LooseRow } from "./ProjectsLoose";
import { askAboutProject, canAskAboutProject, startChat } from "./projectAsk";
import { canStartTerminal, startTerminal } from "./projectSetup";
import { EarlierFold, EntryIcon, EntryRow, SectionHead, useOpen, type MenuAt } from "./rows";

/** Projects in sight before "More". */
const SHOWN = 5;
/** Things of one app that are not open, in sight before the fold. */
const KEPT_SHOWN = 8;
const OFFERED_SHOWN = 4;
const NEW_KEY = "project:new";

// ---------------------------------------------------------------- the tile

/** Lines a tile has room for. */
const LINES = 4;
/**
 * A project's mark: its own colour, with a line per app inside, each as long as that app's share of the largest. Two projects of one
 * colour still differ by their lines, and the lines grow as the project does. An empty one is an outline.
 */
export function ProjectTile({ p, size = 18 }: { p: Project; size?: number }) {
  const layers = stripesOf(p).slice(0, LINES);
  const most = Math.max(1, ...layers.map((l) => l.n));
  return (
    <span class="pj-tile" data-empty={layers.length ? undefined : ""} aria-hidden="true" style={{ "--pj": projectColor(p), "--pj-size": `${size}px` }}>
      {layers.map((l) => <i key={l.appId} style={{ width: `${Math.round(30 + 70 * (l.n / most))}%` }} />)}
    </span>
  );
}

/** A project's band: a stretch per app in that app's colour, as wide as its share. */
function Layers({ p }: { p: Project }) {
  const parts = stripesOf(p);
  return parts.length ? <span class="pj-layers" aria-hidden="true">{parts.map((l) => <i key={l.appId} style={{ flexGrow: l.n, background: l.color }} />)}</span> : null;
}

/** Where the tile of the project being opened or left was, so it glides to its new place. */
let glideFrom: { id: string; rect: DOMRect } | null = null;
function noteTile(id: string, el: Element | null | undefined) {
  const tile = el?.querySelector(".pj-tile");
  glideFrom = tile ? { id, rect: tile.getBoundingClientRect() } : null;
}
/** The tile moves from where it was pressed. Transform only, and not at all with reduced motion. */
function useGlide(id: string, box: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const from = glideFrom;
    if (!from || from.id !== id) return;
    glideFrom = null;
    const el = box.current?.querySelector<HTMLElement>(".pj-tile");
    const to = el?.getBoundingClientRect();
    if (!el || !to?.width || !from.rect.width || reducedMotion() || typeof el.animate !== "function") return;
    el.animate([
      { transformOrigin: "0 0", transform: `translate(${from.rect.left - to.left}px, ${from.rect.top - to.top}px) scale(${from.rect.width / to.width})` },
      { transformOrigin: "0 0", transform: "none" },
    ], { duration: 320, easing: "cubic-bezier(.2, .9, .25, 1)" });
  }, [id]);
}

/** Open a project from a press on something that shows its tile. */
function open(p: Project, from?: Element | null) {
  noteTile(p.id, from);
  enterProject(p.id);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".pj-head .pj-name")?.focus({ preventScroll: true }));
}

// ---------------------------------------------------------------- dropping rows

/** What the drag stands for: the sidebar's own rows, or what an app's list said it is carrying when the drag has the app's mark. */
const heldRows = (ev: DragEvent): readonly SbEntry[] => sbDragAll.peek().length ? sbDragAll.peek()
  : onlyYou.peek() && ev.dataTransfer && [...ev.dataTransfer.types].includes(CARRY_MARK) ? projectCarry.peek() : [];
/** Rows of the drag that could go in (`p` null: in a new project). */
const takes = (ev: DragEvent, p: Project | null) => heldRows(ev).filter((e) => canHold(e) && !(p && holds(p, e)));
export function dropProps(key: string, p: Project | null, onRows: (rows: SbEntry[]) => void) {
  return {
    "data-drop": sbDrop.value?.key === key ? "into" : undefined,
    onDragOver: (ev: DragEvent) => {
      if (!takes(ev, p).length) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      if (sbDrop.value?.key !== key) sbDrop.value = { key, pos: "into" };
    },
    onDragLeave: (ev: DragEvent) => leave(key, ev),
    onDrop: (ev: DragEvent) => {
      const rows = takes(ev, p);
      if (!rows.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      endDrag();
      projectCarry.value = [];
      onRows(rows);
    },
  };
}
const startWith = (rows: SbEntry[]) => { newProject(rows, { enter: true, rename: true }); };

// ---------------------------------------------------------------- the shelf

function NameField({ p, onDone }: { p: Project; onDone?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { input.current?.focus({ preventScroll: true }); input.current?.select(); }, []);
  const end = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && input.current) editProject(p.id, { name: input.current.value });
    renamingProject.value = null;
    onDone?.();
  };
  return (
    <input ref={input} class="pj-rename" type="text" data-own-escape="" aria-label="Project name" defaultValue={p.name} maxLength={MAX_NAME} onBlur={() => end(true)}
      onKeyDown={(e) => {
        if (e.isComposing) return;
        if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(e.key === "Enter"); }
      }} />
  );
}

function ShelfRow({ p, onMenu }: { p: Project; onMenu: (at: PanelAt) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useGlide(p.id, box);
  const calls = heldBy(p, entries.value).some((h) => h.live && (h.live.state?.asks || h.live.state?.unread || askingOf(h.live)));
  const inside = insideWords(p, appName);
  const apps = appsOf(p);
  const menuAt = (x: number, y: number) => onMenu({ id: p.id, x, y });
  return (
    <div ref={box} class="sb-item pj-row" data-project={p.id} data-rest-scope="" {...dropProps(`project:${p.id}`, p, (rows) => { addToProject(p.id, rows); })}>
      <button type="button" class="sb-r" onContextMenu={(ev) => { ev.preventDefault(); menuAt(ev.clientX, ev.clientY); }} aria-label={[p.name, p.team ? "team project" : "", inside, calls ? "something new inside" : ""].filter(Boolean).join(", ")} title={`${p.name}\n${inside}`}
        onClick={() => open(p, box.current)}
        onKeyDown={(ev) => { if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) { ev.preventDefault(); const r = ev.currentTarget.getBoundingClientRect(); menuAt(r.left, r.bottom); } }}>
        <ProjectTile p={p} />
        <span class="pj-names"><span class="t">{p.name}</span><Layers p={p} /></span>
        <span class="sb-right">
          {calls && <span class="sb-dot" aria-hidden="true" />}
          <span class="pj-apps" aria-hidden="true">{apps.slice(0, 3).map((id) => <AppIcon key={id} src={api.iconUrl(id)} size={14} fallback="box" />)}</span>
          {apps.length > 3 && <span class="sb-meta num" aria-hidden="true">+{apps.length - 3}</span>}
        </span>
      </button>
      <span class="sb-hov">
        <button type="button" class="sb-x" data-rest="hover" aria-label={`More for ${p.name}`} title="More" onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); menuAt(r.left, r.bottom + 4); }}><Icon name="more" size={12} /></button>
      </span>
    </div>
  );
}

/** How long a drag rests on the folded heading before the projects open under it. */
const SPRING_MS = 350;

/**
 * The projects of this workspace. `compact` is the tabs-only sidebar: folded to its heading until the person opens it there, and
 * it opens by itself while rows are held over it.
 */
export function ProjectsShelf({ compact }: { compact?: boolean }) {
  const [menu, setMenu] = useState<PanelAt | null>(null);
  const [all, setAll] = useState(false);
  const [sprung, setSprung] = useState(false);
  const id = compact ? "projects:tabs" : "projects";
  const kept = useOpen(id, !compact);
  const spring = useRef<ReturnType<typeof setTimeout>>();
  const dragging = sbDragAll.value.length > 0 || projectCarry.value.length > 0;
  useEffect(() => { if (!dragging) { clearTimeout(spring.current); setSprung(false); } }, [dragging]);
  useEffect(() => () => clearTimeout(spring.current), []);
  if (!labProjects.value) return null;
  const list = projects.value;
  const isOpen = kept || sprung;
  const shown = all ? list : list.slice(0, SHOWN);
  const make = () => { newProject([], { enter: true, rename: true }); };
  const drop = dropProps(NEW_KEY, null, startWith);
  if (projectsLocked.value) return <p class="pj-note">Your projects were saved by a newer Mini. Update Mini to see them.</p>;
  if (!list.length) {
    return (
      <section class="pj-shelf" aria-label="Projects">
        <div class="sb-item pj-first" {...drop}>
          <button type="button" class="sb-r" onClick={make} title="Group pages, notes and chats that belong together">
            <span class="pj-plus" aria-hidden="true"><Icon name="plus" size={12} stroke={1.8} /></span>
            <span class="t">{dragging ? "Drop here to start a project" : "New project"}</span>
          </button>
        </div>
        {!compact && <LooseRow />}
      </section>
    );
  }
  return (
    <section class="pj-shelf sb-openapps" aria-label="Projects" style={{ "--rows": isOpen ? shown.length : 0 }}
      onDragOver={() => { if (!isOpen && !spring.current && dragging) spring.current = setTimeout(() => { spring.current = undefined; setSprung(true); }, SPRING_MS); }}
      onDragLeave={(ev) => { if (!(ev.relatedTarget instanceof Node && ev.currentTarget.contains(ev.relatedTarget))) { clearTimeout(spring.current); spring.current = undefined; } }}>
      <SectionHead id={id} title="Projects" count={isOpen ? undefined : list.length} defaultOpen={!compact}>
        <button type="button" class="sb-x pj-new" aria-label="New project" title="New project" onClick={make} {...drop}><Icon name="plus" size={12} stroke={1.7} /></button>
      </SectionHead>
      {isOpen && shown.map((p) => <ShelfRow key={p.id} p={p} onMenu={setMenu} />)}
      {isOpen && dragging && (
        <div class="sb-item pj-first" {...drop}>
          <span class="sb-r"><span class="pj-plus" aria-hidden="true"><Icon name="plus" size={12} stroke={1.8} /></span><span class="t">New project with this</span></span>
        </div>
      )}
      {isOpen && list.length > SHOWN && (
        <button type="button" class="pj-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `${list.length - SHOWN} more`}</button>
      )}
      {isOpen && <LooseRow />}
      {menu && <ProjectMenu at={menu} onClose={() => setMenu(null)} />}
    </section>
  );
}

/** The icon rail: the projects opened last. A press goes in and shows the sidebar over the page. */
export function ProjectsRail() {
  if (!labProjects.value || projectsLocked.value || !projects.value.length) return null;
  const cur = currentProject.value?.id;
  return (
    <fieldset class="app-row pj-rail" aria-label="Projects">
      {projects.value.slice(0, 3).map((p) => (
        <button key={p.id} type="button" class="app-btn" aria-label={`Project: ${p.name}`} title={p.name} aria-current={cur === p.id ? "true" : undefined} onClick={() => { enterProject(p.id); sidebarSheet.value = true; }}>
          <ProjectTile p={p} size={20} />
        </button>
      ))}
    </fieldset>
  );
}

// ---------------------------------------------------------------- in a project

/** Pick up where it was left: most of the project's pages are closed, and one press brings them back. Gone once they are open. */
function PickUp({ p }: { p: Project }) {
  const { open, closed } = pagesOf(p, entries.value);
  if (closed.length < 2 || closed.length <= open) return null;
  return (
    <button type="button" class="pj-env pj-pickup" title="They come back as they were" onClick={() => void openPages(closed)}>
      <Icon name="history" size={12} /><span class="t">{open ? `Open its ${closed.length} closed pages` : `Open its ${closed.length} pages`}</span>
    </button>
  );
}

/** The apps of the project as one band: each as wide as its share, and a press opens it. */
function Band({ p }: { p: Project }) {
  const share = new Map(stripesOf(p).map((s) => [s.appId, s.n] as const));
  // A project that keeps what is opened in the Browser has the Browser, before its first page too: its piece of the band says so.
  const apps = [...new Set([...appsOf(p), ...(p.keep ? [BROWSER_APP] : [])])];
  if (!apps.length) return null;
  const front = focused.value?.appId;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of app buttons, not a form; a fieldset brings a form's box and disabled semantics
    <div class="pj-band" role="group" aria-label="Apps in this project">
      {apps.map((id) => {
        const n = share.get(id) ?? 0, app = appById.value.get(id);
        const keeps = !!p.keep && id === BROWSER_APP;
        const words = `${appName(id)}${n ? `, ${n} in this project` : ""}${keeps ? ". Pages you open here are kept" : ""}`;
        return (
          <button key={id} type="button" class="pj-app" data-front={front === id ? "" : undefined} aria-label={`Open ${words}`} title={`Open ${words}`} style={{ flexGrow: Math.max(1, n), "--app": appColor(id) }} onClick={() => showApp(id)}>
            <AppIcon src={api.iconUrl(id)} size={18} fallback={app ? categoryIcon(app) : "box"} />
            {keeps && <span class="pj-keeps" aria-hidden="true"><Icon name="bookmark" size={9} stroke={2.2} /></span>}
          </button>
        );
      })}
    </div>
  );
}

function About({ p, editing, onDone }: { p: Project; editing: boolean; onDone: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);
  useEffect(() => { if (!editing) return; done.current = false; const el = box.current; el?.focus({ preventScroll: true }); el?.setSelectionRange(el.value.length, el.value.length); }, [editing]);
  const end = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && box.current) editProject(p.id, { about: box.current.value });
    onDone();
  };
  if (!editing) return p.about ? <p class="pj-about">{p.about}</p> : null;
  return (
    <textarea ref={box} class="pj-about-edit" data-own-escape="" rows={3} maxLength={MAX_ABOUT} aria-label={`What ${p.name} is for`} placeholder="What is this project for?" defaultValue={p.about ?? ""} onBlur={() => end(true)}
      onKeyDown={(e) => {
        if (e.isComposing) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); }
        else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); end(true); }
      }} />
  );
}

/** The top of the sidebar while in a project: the way back, its name, what it is for and its apps. */
export function ProjectHead({ p }: { p: Project }) {
  const box = useRef<HTMLDivElement>(null);
  useGlide(p.id, box);
  const [menu, setMenu] = useState<PanelAt | null>(null);
  const [adding, setAdding] = useState<PanelAt | null>(null);
  const [about, setAbout] = useState(false);
  const back = () => {
    noteTile(p.id, box.current);
    leaveProject();
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.pj-row[data-project="${CSS.escape(p.id)}"] .sb-r`)?.focus({ preventScroll: true }));
  };
  const under = (el: Element, dx = 0): PanelAt => { const r = el.getBoundingClientRect(); return { id: p.id, x: Math.max(8, r.left + dx), y: r.bottom + 4 }; };
  const held = heldBy(p, entries.value).filter((h) => h.item.kind === "tab");
  const openRows = held.flatMap((h) => (h.live && !h.live.pinned && canCloseRow(h.live) ? [h.live] : []));
  const closedPages = pagesOf(p, entries.value).closed;
  const pages = { open: openRows.length, closed: closedPages.length, putAway: () => { void closeRows(openRows); }, bringBack: () => { void openPages(closedPages); } };
  return (
    <div ref={box} class="pj-head" style={{ "--pj": projectColor(p) }} data-mini-region="shell.sidebar.project" data-mini-region-label="Project">
      <button type="button" class="pj-back" onClick={back}><Icon name="left" size={11} stroke={1.8} /><span class="t">Everything</span></button>
      <div class="pj-title">
        <ProjectTile p={p} size={28} />
        {renamingProject.value === p.id
          ? <NameField key={p.id} p={p} onDone={() => requestAnimationFrame(() => { if (document.activeElement === document.body) box.current?.querySelector<HTMLElement>(".pj-name")?.focus({ preventScroll: true }); })} />
          : <button type="button" class="pj-name" title={p.team ? `${p.name}\nA project of your team` : "Rename"} disabled={!!p.team} onClick={() => { renamingProject.value = p.id; }} onContextMenu={(ev) => { ev.preventDefault(); setMenu({ id: p.id, x: ev.clientX, y: ev.clientY }); }}>{p.name}</button>}
        <button type="button" class="sb-x" aria-label={`Add to ${p.name}`} title="Add…" aria-haspopup="dialog" aria-expanded={!!adding} onClick={(ev) => setAdding(under(ev.currentTarget, -230))}><Icon name="plus" size={14} stroke={1.7} /></button>
        <button type="button" class="sb-x" aria-label={`More for ${p.name}`} title="More" aria-haspopup="menu" aria-expanded={!!menu} onClick={(ev) => setMenu(under(ev.currentTarget, -200))}><Icon name="more" size={14} /></button>
      </div>
      <About p={p} editing={about} onDone={() => setAbout(false)} />
      <Band p={p} />
      {renamingProject.value !== p.id && <EnvironmentLine p={p} />}
      {menu && <ProjectMenu at={menu} onClose={() => setMenu(null)} onAbout={() => setAbout(true)} pages={pages} onAsk={canAskAboutProject() ? () => askAboutProject(p) : undefined} />}
      {adding && <AddThings at={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

/** A thing whose app does not list it now: a page that was closed, a note while Notes is not open. A press opens it. */
function KeptRow({ p, h }: { p: Project; h: Held }) {
  const i = h.item;
  // While someone else may be looking the name is not said, whichever app it is from.
  const title = onlyYou.value ? i.title : maskedTitle(i);
  const site = i.kind === "tab" && onlyYou.value ? prettySite(domainOf(i.url)) : "";
  const icon = { appId: i.appId, id: i.id, kind: i.kind, title } as SbEntry;
  const share = shareMenuFor(p, i);
  return (
    <div class="sb-item pj-kept" data-rest-scope="" data-kept={itemKey(i)}>
      <button type="button" class="sb-r" aria-label={[title, site, "not open"].filter(Boolean).join(", ")} title={[title, site].filter(Boolean).join("\n")} onClick={() => void openItem(p, i)}
        onKeyDown={(ev) => { if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); removeFromProject(p.id, new Set([itemKey(i)])); } }}>
        {site ? <span class="pj-site" aria-hidden="true">{site[0]?.toUpperCase()}</span> : <EntryIcon e={icon} />}
        <span class="t">{title}</span>
        {site && <span class="sb-sub">{site}</span>}
      </button>
      <span class="sb-hov">{share && <button type="button" class="sb-x" data-rest="hover" aria-label={`${share.words} ${title}`} title={share.words} onClick={share.run}><Icon name="users" size={12} /></button>}<button type="button" class="sb-x" data-rest="hover" aria-label={`Take ${title} out of ${p.name}`} title={`Take out of ${p.name}`} onClick={() => removeFromProject(p.id, new Set([itemKey(i)]))}><Icon name="x" size={11} stroke={1.7} /></button></span>
    </div>
  );
}

/** The plus beside an app inside a project: what it makes goes in the project, and a chat or a terminal starts with its environment. */
function makeHere(p: Project, appId: string) {
  if (appId === AGENT_APP && (p.env || p.about) && canAskAboutProject()) return startChat(p);
  if (appId === "dev.mini.terminal" && p.env && canStartTerminal(p.env)) return void startTerminal(p, p.env);
  expectMade(p.id, appId);
  void sidebarCreate(appId);
}

/** A small mark on a thing the team can open. */
function Shared({ on, children }: { on: boolean; children: ComponentChildren }): ComponentChildren {
  return on ? <div class="pj-shared">{children}<span class="pj-shared-mark" title="The team can open this"><Icon name="users" size={9} stroke={2.2} /><span class="sr-only">Shared with the team</span></span></div> : children;
}

function AppShelf({ p, appId, held, onMenu }: { p: Project; appId: string; held: readonly Held[]; onMenu: (m: MenuAt) => void }) {
  const id = `pj:${p.id}:${appId}`;
  const isOpen = useOpen(id);
  const app = appById.value.get(appId);
  const create = app ? sidebarCreateLabel(app.manifest) : null;
  const live = held.flatMap((h) => (h.live ? [{ key: itemKey(h.item), entry: h.live }] : [])), kept = held.filter((h) => !h.live);
  const early = kept.slice(0, KEPT_SHOWN), rest = kept.slice(KEPT_SHOWN);
  const more = `${id}:more`;
  return (
    <>
      <SectionHead id={id} title={appName(appId)} count={isOpen ? undefined : held.length}>
        {create && <button type="button" class="sb-x pj-new" aria-label={`${create} in ${p.name}`} title={create} onClick={() => makeHere(p, appId)}><Icon name="plus" size={12} stroke={1.7} /></button>}
      </SectionHead>
      {isOpen && appId === BROWSER_APP && <PickUp p={p} />}
      {isOpen && live.map((h) => <Shared key={h.key} on={sharedKeys.value.has(h.key)}><EntryRow node={{ entry: h.entry, children: [] }} onMenu={onMenu} sibs={`project:${p.id}:${appId}`} /></Shared>)}
      {isOpen && early.map((h) => <Shared key={itemKey(h.item)} on={sharedKeys.value.has(itemKey(h.item))}><KeptRow p={p} h={h} /></Shared>)}
      {isOpen && rest.length > 0 && (
        <EarlierFold label="More" count={rest.length} noun="item" open={folded.value.has(`open:${more}`)} onToggle={() => toggleFold(`open:${more}`)}>{rest.map((h) => <KeptRow key={itemKey(h.item)} p={p} h={h} />)}</EarlierFold>
      )}
    </>
  );
}

/** What is in front or was opened since the person came in, and is not in the project: offered, never put in by itself. */
function Offered({ p, rows, onMenu }: { p: Project; rows: readonly SbEntry[]; onMenu: (m: MenuAt) => void }) {
  if (!rows.length) return null;
  const shown = rows.slice(0, OFFERED_SHOWN);
  return (
    <section class="pj-offer" aria-label={`Not in ${p.name} yet`}>
      <div class="pj-offer-h"><span class="t">Not in {p.name} yet</span>{rows.length > 1 && <button type="button" class="pj-link" onClick={() => addToProject(p.id, rows)}>Add all {rows.length}</button>}</div>
      {shown.map((e) => (
        <div key={keyOf(e)} class={`sb-item${e.selected ? " sel" : ""}`} data-entry={keyOf(e)} data-rest-scope="">
          <button type="button" class="sb-r" onContextMenu={(ev) => { ev.preventDefault(); onMenu({ e, x: ev.clientX, y: ev.clientY }); }} aria-current={e.selected ? "true" : undefined} title={e.title} onClick={() => void sidebarCommand(e, "activate")}><EntryIcon e={e} /><span class="t">{e.title}</span></button>
          <span class="pj-acts">
            <button type="button" class="sb-x" aria-label={`Not now: ${e.title}`} title="Not now" data-rest="hover" onClick={() => passOver(e)}><Icon name="x" size={11} stroke={1.7} /></button>
            <button type="button" class="pj-put" aria-label={`Add ${e.title} to ${p.name}`} onClick={() => addToProject(p.id, [e])}>Add</button>
          </span>
        </div>
      ))}
    </section>
  );
}

/** The list of the sidebar while in a project. */
export function ProjectList({ p, onMenu }: { p: Project; onMenu: (m: MenuAt) => void }): ComponentChildren {
  const rows = entries.value;
  const shelves = shelvesOf(heldBy(p, rows), rows);
  const offered = offeredRows.value;
  const front = offered.filter((e) => e.selected);
  return (
    <div key={p.id} class="pj-list" {...dropProps(`project:${p.id}:list`, p, (r) => { addToProject(p.id, r); })}>
      {shelves.map((s) => <AppShelf key={s.appId} p={p} appId={s.appId} held={s.held} onMenu={onMenu} />)}
      {!shelves.length && (
        <div class="pj-empty">
          <p class="lead">Nothing in {p.name} yet.</p>
          {front.length > 0 && <button type="button" class="pj-go" onClick={() => addToProject(p.id, front)}><Icon name="plus" size={12} stroke={1.8} />Add what's in front</button>}
          <p>Go back to {activeLabel.value.workspace} and drop anything from the list on this project, or press P on it.</p>
        </div>
      )}
      <TeamShelf p={p} />
      <Offered p={p} rows={shelves.length ? offered : offered.filter((e) => !e.selected)} onMenu={onMenu} />
    </div>
  );
}

/** P on a row of the sidebar: which projects it is in. Answers true when it took the key. */
export function projectRowKey(ev: KeyboardEvent): boolean {
  if (!labProjects.peek() || ev.defaultPrevented || (ev.key !== "p" && ev.key !== "P") || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return false;
  const at = ev.target instanceof HTMLElement && !ev.target.closest("input, textarea, [contenteditable]") ? ev.target.closest<HTMLElement>("[data-entry]") : null;
  const e = at && entries.peek().find((x) => keyOf(x) === at.dataset.entry);
  if (!e) return false;
  ev.preventDefault();
  const r = at.getBoundingClientRect();
  projectPick.value = { rows: [e], x: r.left + 24, y: r.bottom };
  return true;
}
