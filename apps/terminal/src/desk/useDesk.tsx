// The Terminal's part of "A project keeps its files and terminals" (Labs; model.ts holds the rules). App.tsx keeps one `Desk`, asks it which
// tabs show and which is in front, and places what `useDesk` returns. With the switch off every tab shows and nothing here is drawn.
import { MenuItem, MenuSep, Popover, ProjectChip, ProjectSwatch, arrive, deskName, goToProject, markActed, motionLevel, onDeskPut, onProjectDesk, projectDeskNow, type DeskProject } from "@mini/kit";
import { type FolderStat, hostFolder } from "@mini/kit/src/workspacePath";
import { mini } from "@mini/sdk";
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { panes, type Tab } from "../layout";
import { folderWords } from "../openTerminal";
import type { SessionView } from "../sessions";
import "./desk.css";
import { Desk, byHand, byUrgency, doing, inProject, newsOf, openWords } from "./model";
import type { Past } from "./past";
import type { SessionsSaid } from "./sessions";
import { FolderPlaces, homeFrom, strayIn } from "./where";

/** Terminals elsewhere in sight in the menu, the most urgent of them; "More" opens the rest in place. */
const SHOWN = 8;
/** How long the shell has to answer a pick made here, for the terminal to take the keyboard when it does. */
const ANSWER_MS = 3000;

export const newDesk = (): Desk => new Desk(projectDeskNow(), () => (mini as { context?: { workspace?: string } }).context?.workspace);
/** Where a new tab starts in this project, as the host takes it; "" where the project does not say. */
export const deskFolder = (p: DeskProject | null): string => (p?.folder ? hostFolder(p.folder) : "");

const refused = new Set<string>();
/** The project's folder can't be opened and the terminal started where one does without it. Said once for each folder. */
export function sayFolderGone(cwd: string): void {
  if (refused.has(cwd)) return;
  refused.add(cwd);
  mini.ui.toast(`The project's folder, ${folderWords(cwd)}, is gone or can't be opened. The terminal started in the usual folder.`);
}

/** Programs whose shell is on another computer: what they say of a folder is not about one here. */
const FAR = /^(?:ssh|mosh(?:-client)?|telnet|docker|podman|kubectl)$/;
const folders = new FolderPlaces(((p) => mini.fs.stat(p)) as FolderStat);
let home = "";
/** A terminal was started in `cwd`, as asked for: the first in `~/…` says where the home folder is (where.ts). Kept while Terminal is open. */
export function startedIn(cwd: string | undefined, got: unknown): void { home = homeFrom(cwd, got) || home; }

let asked = Number.NEGATIVE_INFINITY;
/** Take Mini to the desk that shows this tab, when this one does not. The tab is in front there already (`Desk.front`); the shell's word follows. */
export function follow(desk: Desk, t: Tab | undefined): void {
  if (!t || desk.shows(t)) return;
  asked = Date.now();
  goToProject(desk.home(t)?.id ?? null);
}
/** The keyboard is the terminal's when the desk changes: it was in here, or the person picked the terminal. A press in Mini's sidebar keeps it there. */
export const deskTakesKeys = (): boolean => document.hasFocus() || Date.now() - asked < ANSWER_MS;

export interface DeskDeps {
  desk: Desk;
  tabs: Tab[];
  sessions: readonly SessionView[];
  label(t: Tab): string;
  /** The key of the tab in front, and the folder a session's shell is in now. */
  front: string | null;
  folder(id: string): string;
  /** Where past commands ran hears the shell's word too. */
  past: Past;
  /** Tells Mini's sidebar which project each session is of. */
  said: SessionsSaid;
  /** The sessions whose shell runs, null while the list is not there yet. */
  running(): ReadonlySet<string> | null;
  /** The tabs are read. Until then the word waits in the desk, and reading them takes it into account. */
  loaded(): boolean;
  /** The desk shows other tabs now: bring the one that belongs in front there. */
  turn(): void;
  /** Go to this session's tab, wherever it is. */
  pick(id: string): void;
  /** Put this tab in a project, or in none. */
  move(key: string, project: string | undefined): void;
  strip: RefObject<HTMLElement | null>;
  side: RefObject<HTMLElement | null>;
}

export interface DeskView {
  /** The project at the front of the row of tabs. */
  chip: JSX.Element;
  /** How many terminals are elsewhere and what they do, with its menu; null when there are none. */
  elsewhere: JSX.Element | null;
  /** Which project a tab is of, where tabs of several show together, and for the one in front whose folder it is in when that is another. */
  mark(t: Tab): { tile: JSX.Element | null; said: string } | null;
  /** "In Trip's folder", beside how the last command ended: the terminal in front is in the folder of a project its tab is not of. */
  folder: JSX.Element | null;
  /** The row of a tab's menu that puts it in a project or takes it out; null when there is nothing to offer. */
  row(t: Tab, at: { x: number; y: number }, close: () => void): JSX.Element | null;
  /** The list of projects that row opens. */
  menu: JSX.Element | null;
  /** The words for a project with no terminal yet; null outside projects. */
  none: { title: string; body?: ComponentChildren } | null;
}

export function useDesk(d: DeskDeps): DeskView {
  const { desk } = d;
  const [, redraw] = useState(0);
  const now = useRef(d);
  now.current = d;
  const ease = useRef(false);
  useLayoutEffect(() => {
    const hear = (word: Parameters<Desk["hear"]>[0]) => {
      const was = desk.word, key = desk.key, news = desk.hear(word);
      now.current.past.heard();
      if (desk.word !== word || !word) now.current.said.forgotten();
      if (!news) return;
      redraw((n) => n + 1);
      if (!now.current.loaded()) return;
      if (was && word && key !== desk.key && motionLevel() === "full") { ease.current = true; markActed(); } // a press in Mini's sidebar is not seen from here
      now.current.turn();
    };
    hear(projectDeskNow());
    return onProjectDesk(hear);
  }, [desk]);
  // Its rows in Mini's sidebar follow the tabs, and a session the person took out of a project there leaves it here, with its whole tab.
  useEffect(() => { d.said.say(desk, d.tabs, d.running()); }, [desk.word, d.tabs, d.sessions]);
  useEffect(() => onDeskPut((p) => {
    if (p.workspace !== desk.word?.workspace || !now.current.loaded()) return;
    for (const t of now.current.tabs) {
      if (!panes(t.layout).some((id) => p.sessions.includes(id))) continue;
      const own = desk.known(t.project)?.id;
      if (p.in ? !own : own === p.project) now.current.move(t.key, p.in ? p.project : undefined);
    }
  }), [desk]);
  // Other tabs in the row and other rows in the list: they fade in as one, and no row slides (`desk.drawn`, read by App's list motion).
  useLayoutEffect(() => {
    if (desk.drawn === desk.key) return;
    desk.drawn = desk.key;
    if (ease.current) for (const el of [d.strip.current, d.side.current]) if (el) arrive(el);
    ease.current = false;
  });

  const front = d.tabs.find((t) => t.key === d.front), stray = useStray(desk, front, front && d.sessions.find((s) => s.id === front.focus), d.folder);
  const inFolder = stray && (stray.name ? `${stray.name}'s folder` : "a project's folder");

  const [moving, setMoving] = useState<{ x: number; y: number; key: string } | null>(null);
  const { word, here } = desk, projects = word?.projects ?? [];
  const states = (tabs: Tab[]) => tabs.map((t) => doing(t, d.sessions).state);
  const targets = (t: Tab) => projects.filter((p) => !inProject(t, p));
  /** The project whose id the tab carries, when taking that away takes it out: put there by hand, it is taken out by hand. */
  const own = (t: Tab) => { const p = desk.known(t.project); return p && !byHand(t, p) ? p : null; };
  const moved = moving ? desk.shown(d.tabs).find((t) => t.key === moving.key) : undefined;
  const away = desk.elsewhere(d.tabs);

  return {
    chip: <ProjectChip desk={word} openIn={(id) => openWords(states(id === null ? d.tabs : d.tabs.filter((t) => projects.some((p) => p.id === id && inProject(t, p)))))} />,
    elsewhere: away.length ? <Elsewhere desk={desk} tabs={away} sessions={d.sessions} label={d.label} pick={d.pick} /> : null,
    mark: (t) => {
      const homes = here ? [] : desk.homes(t);
      const names = homes.map((p) => p.name).filter(Boolean), at = inFolder && t === front ? inFolder : "";
      if (!homes[0]) return at ? { tile: null, said: `In ${at}` } : null;
      return { tile: <ProjectSwatch color={homes[0].color || "var(--muted)"} />, said: `${names.length ? `In ${names.join(" and ")}` : "In a project"}${at && `, in ${at}`}` };
    },
    folder: stray && (
      <span class="desk-at" title={`This terminal is in ${inFolder}. Its tab is not in that project.`}>
        <ProjectSwatch color={stray.color || "var(--muted)"} /><span class="desk-at-words">In {inFolder}</span>
      </span>
    ),
    row: (t, at, close) => {
      const mine = own(t), to = targets(t), only = to[0];
      if (!mine && !only) return null;
      if (projects.length > 1) return <MenuItem icon="folder" onClick={() => { close(); setMoving({ ...at, key: t.key }); }}>Move to a project…</MenuItem>;
      return mine
        ? <MenuItem icon="folder" onClick={() => { close(); d.move(t.key, undefined); }}>{`Take out of ${called(mine)}`}</MenuItem>
        : <MenuItem icon="folder" onClick={() => { close(); if (only) d.move(t.key, only.id); }}>{`Keep in ${called(only)}`}</MenuItem>;
    },
    menu: moving && moved
      ? <MoveMenu at={moving} projects={targets(moved)} own={own(moved)} onClose={() => setMoving(null)} move={(id) => { setMoving(null); d.move(moved.key, id); }} />
      : null,
    none: here ? { title: `No terminal in ${here.name || "this project"} yet.`, ...(here.folder ? { body: <>A new one starts in <span class="desk-in">{here.folder}</span></> } : {}) } : null,
  };
}

/** The project whose folder this tab's terminal is in, when it is none of the tab's. Null until the host said where that folder is. */
function useStray(desk: Desk, tab: Tab | undefined, view: SessionView | undefined, folder: (id: string) => string): DeskProject | null {
  const { word } = desk, workspace = word?.workspace ?? "";
  const cwd = word?.projects.some((p) => p.folder) && view && !view.ended && !FAR.test(view.fg ?? "") ? folder(view.id) : "";
  const [got, setGot] = useState<{ workspace: string; cwd: string; rel: string | null } | null>(null);
  const known = cwd ? folders.get(workspace, cwd) : undefined;
  // Asked when the terminal in front comes to a folder that was not asked about yet, never for a key or a line of output.
  useEffect(() => {
    if (!cwd || known !== undefined) return;
    let dead = false;
    void folders.ask(workspace, cwd).then((rel) => { if (!dead) setGot({ workspace, cwd, rel }); });
    return () => { dead = true; };
  }, [workspace, cwd]);
  const rel = known ?? (got && got.cwd === cwd && got.workspace === workspace ? got.rel : undefined);
  return cwd && tab && rel !== undefined ? strayIn(word, cwd, { rel, home }, desk.homes(tab)) : null;
}

/** A project inside a sentence. */
const called = (p: DeskProject | undefined): string => p?.name || "the project";

/** More rows came in place of the "More…" that was pressed: the keyboard goes back to the first row, never to the page. */
function useFirstRow(all: boolean) {
  const first = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (all) first.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true }); }, [all]);
  return first;
}

function MoveMenu({ at, projects, own, onClose, move }: { at: { x: number; y: number }; projects: readonly DeskProject[]; own: DeskProject | null; onClose: () => void; move: (id: string | undefined) => void }) {
  const [all, setAll] = useState(false);
  const first = useFirstRow(all);
  const list = all ? projects : projects.slice(0, SHOWN);
  return (
    <Popover x={at.x} y={at.y} width={268} label="Move to a project" onClose={onClose}>
      <div ref={first} role="presentation">
        {list.map((p) => (
          <button key={p.id} type="button" role="menuitem" class="mi" onClick={() => move(p.id)}>
            <span class="mi-ic"><ProjectSwatch color={p.color || "var(--muted)"} /></span><span class="t">{deskName(p)}</span>
          </button>
        ))}
      </div>
      {list.length < projects.length && <MenuItem onClick={() => setAll(true)}>More…</MenuItem>}
      {own && <>{projects.length > 0 && <MenuSep />}<MenuItem icon="x" onClick={() => move(undefined)}>{`Take out of ${called(own)}`}</MenuItem></>}
    </Popover>
  );
}

/** "3 elsewhere, 1 running", and the list of them by project. A press on one goes to where it is. */
function Elsewhere({ desk, tabs, sessions, label, pick }: { desk: Desk; tabs: Tab[]; sessions: readonly SessionView[]; label: (t: Tab) => string; pick: (id: string) => void }) {
  const [menu, setMenu] = useState<{ x: number; y: number; all: boolean } | null>(null);
  const first = useFirstRow(!!menu?.all);
  const rows = byUrgency(tabs.map((t) => ({ tab: t, home: desk.home(t), ...doing(t, sessions) })));
  const news = newsOf(rows.map((r) => r.state)), count = `${tabs.length} elsewhere`;
  const list = menu?.all ? rows : rows.slice(0, SHOWN);
  const groups = [...(desk.word?.projects ?? []), null].map((p) => ({ p, rows: list.filter((r) => (r.home?.id ?? null) === (p?.id ?? null)) })).filter((g) => g.rows.length);
  // Everything it knows is in the name; the row shows the most urgent, which may be all there is room for.
  const said = [count, ...news.map((n) => n.text)].join(", ");
  // The tabs it lists may all be gone, or shown here now.
  useEffect(() => { setMenu(null); }, [desk.key]);
  return (<>
    <button type="button" class="desk-else" aria-haspopup="menu" aria-expanded={!!menu} aria-label={said} title={`Terminals outside this project: ${said}`}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, r.left), y: r.bottom + 4, all: false }); }}>
      {news[0] && <i class="desk-dot" data-state={news[0].state} aria-hidden="true" />}
      <span>{[count, news[0]?.text].filter(Boolean).join(", ")}</span>
    </button>
    {menu && (
      <Popover x={menu.x} y={menu.y} width={300} label="Terminals elsewhere" onClose={() => setMenu(null)}>
        <div ref={first} role="presentation">
          {groups.map(({ p, rows: its }) => (
            // biome-ignore lint/a11y/useSemanticElements: a group of rows inside a menu, which a fieldset is not
            <div key={p?.id ?? ""} role="group" aria-label={p ? deskName(p) : "Not in a project"}>
              <div class="desk-of" aria-hidden="true"><ProjectSwatch color={p ? p.color || "var(--muted)" : undefined} /><span>{p ? deskName(p) : "Not in a project"}</span></div>
              {its.map((r) => (
                <button key={r.tab.key} type="button" role="menuitem" class="mi" title={`${label(r.tab)} · ${r.words}`} onClick={() => { setMenu(null); pick(r.tab.focus); }}>
                  <span class="mi-ic"><i class="desk-dot" data-state={r.state} aria-hidden="true" /></span>
                  <span class="t">{label(r.tab)}<span class="mi-sub"><span class="sr-only">, </span>{r.words}</span></span>
                </button>
              ))}
            </div>
          ))}
        </div>
        {list.length < rows.length && <MenuItem onClick={() => setMenu({ ...menu, all: true })}>More…</MenuItem>}
      </Popover>
    )}
  </>);
}
