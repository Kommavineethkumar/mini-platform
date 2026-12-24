// Projects (labs.projects, docs/design/projects.md), the pure part: a project is a named group inside one workspace that points
// at things from any app (tabs, notes, chats, boards, files), the apps that matter for it and a few words on what it is for.
//
// It only ever points. A thing in a project stays its app's: it can be in several projects, taking it out or deleting the
// project never closes or deletes it, and putting it in never shows it to anyone. A private tab is never written down. No
// signals and no storage here (state/projectsStore.ts owns those).
import { isOwnBoardId } from "@mini/types/projectBoard";
import { pageUrl } from "@mini/types/pageAddress";
import { type ProjectEnv, readEnv } from "@mini/types/projectEnv";
import { envWords } from "./projectEnv";
import { colorOf, keyOf, type EntryKind, type SbEntry } from "./sidebarModel";


export interface ProjectItem {
  appId: string;
  /** The app's own id for it. A tab that was closed and opened again comes back under another id, found by its address. */
  id: string;
  kind: EntryKind;
  /** The name it had when last seen, so it can be listed before its app is open. At most 120 characters. */
  title: string;
  /** A page's address, without sign-in details (`pageUrl`). */
  url?: string;
  addedAt: number;
  /** An event on the schedule of a team's project: that project, by its id. Without it, it is on the workspace's own. */
  place?: string;
  /** The copy of it the team has (Portal's id), noted when the person shared it (state/projectShare.ts). */
  shareId?: string;
}

export interface Project {
  /** "pj_" and 8 base36 characters, or `team:<id>` for a team's project the person has put nothing in yet. */
  id: string;
  name: string;
  /** A name from PROJECT_COLORS. */
  color: string;
  /** What it is for, in the person's words. */
  about?: string;
  /** Apps the person put in by hand, beside the ones its things bring. */
  apps: string[];
  items: ProjectItem[];
  /** The team's project (Portal) this belongs to, by its id. What the person groups here is still only theirs. */
  team?: string;
  /** What it needs to be worked on (state/projectEnv.ts). */
  env?: ProjectEnv;
  /** The person said "Not now" when asked whether it needs one. */
  envAsked?: true;
  /** The board it was laid out on (state/projectBoard.ts): one of the person's own in Canvas, by its id. */
  board?: string;
  /** The person's projects it may ask and that may ask it, by id: written on both. One that is gone counts for nothing. */
  asks?: string[];
  openedAt: number;
  createdAt: number;
}

export interface ProjectsState { v: 1; projects: Project[] }

export { pageUrl };
export const PROJECTS_VERSION = 1 as const;
export const MAX_PROJECTS = 60;
export const MAX_ITEMS = 300;
export const MAX_APPS = 24;
export const MAX_NAME = 60;
export const MAX_TITLE = 120;
export const MAX_ABOUT = 2000;
export const PROJECT_COLORS = ["blue", "purple", "green", "orange", "pink", "teal", "yellow", "red", "indigo", "brown"] as const;

export const emptyProjects = (): ProjectsState => ({ v: PROJECTS_VERSION, projects: [] });
export const newProjectId = (rand: () => number = Math.random) => `pj_${Array.from({ length: 8 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;
export const cleanName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
const clip = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);

// ---------------------------------------------------------------- colours

/** Each of Mini's own apps keeps one colour in every project's band; another app gets one from its id. */
const APP_COLOR: Readonly<Record<string, string>> = {
  "dev.mini.browser": "blue", "dev.mini.notes": "yellow", "dev.mini.agent": "orange", "dev.mini.canvas": "purple", "dev.mini.creative": "pink",
  "dev.mini.builder": "green", "dev.mini.editor": "teal", "dev.mini.terminal": "gray", "dev.mini.reader": "red", "dev.mini.files": "brown", "dev.mini.teamboard": "indigo",
};
export const appColor = (appId: string): string => colorOf(appId, APP_COLOR[appId]);
export const projectColor = (p: Pick<Project, "id" | "color">): string => colorOf(p.id, p.color);
/** The colour used least so far, in the palette's order. */
export function nextColor(list: readonly Pick<Project, "color">[]): string {
  const n = (c: string) => list.filter((p) => p.color === c).length;
  return PROJECT_COLORS.reduce((best, c) => (n(c) < n(best) ? c : best), PROJECT_COLORS[0] as string);
}

// ---------------------------------------------------------------- what may go in

/** A row a project may hold. Never a private or hidden one, a run (its chat is the thing), or a row that only repeats a link. */
export function canHold(e: SbEntry): boolean {
  if (e.private || e.redacted || e.kind === "run" || e.id.startsWith("found:") || e.id.startsWith("pty:") || e.id.startsWith("closed:")) return false;
  // A tab is held by its address: a new tab page, a local file or a page of Mini's own has none that would open again.
  return e.kind !== "tab" || !!pageUrl(e.url);
}

export function itemOf(e: SbEntry, now: number): ProjectItem | null {
  if (!canHold(e)) return null;
  const url = e.kind === "tab" ? pageUrl(e.url) : undefined;
  return { appId: e.appId, id: e.id, kind: e.kind, title: clip(e.title, MAX_TITLE) || "Untitled", ...(url ? { url } : {}), addedAt: now, ...(e.appId === SCHEDULE_APP && e.place ? { place: e.place } : {}) };
}

export const itemKey = (i: Pick<ProjectItem, "appId" | "id">) => keyOf(i);

export const FILES_APP = "dev.mini.files", READER_APP = "dev.mini.reader", EDITOR_APP = "dev.mini.editor";
/** The things of this app are events, by its own ids: "me:" stands before one that only the person can see in a team's workspace. */
export const SCHEDULE_APP = "dev.mini.schedule";
/** The project without its events: while they have no place in it (Labs, "Events in projects"), and in all the Agent is told. */
export function withoutEvents<P extends Pick<Project, "items">>(p: P): P {
  return p.items.some((i) => i.appId === SCHEDULE_APP) ? { ...p, items: p.items.filter((i) => i.appId !== SCHEDULE_APP) } : p;
}
/** What Files and Reader put before the path of a thing that is open. */
export const OPEN_PREFIX = "open:";
export const afterOpen = (id: string) => (id.startsWith(OPEN_PREFIX) ? id.slice(OPEN_PREFIX.length) : id);
/** The same for every id one thing goes by: Reader lists an open PDF as `open:<path>` and a pinned one as its path alone. */
export const thingKey = (i: Pick<ProjectItem, "appId" | "id">): string => (i.appId === READER_APP ? keyOf({ appId: i.appId, id: afterOpen(i.id) }) : keyOf(i));

// ---------------------------------------------------------------- what a project holds now

/** One thing of a project: the row its app lists now, or null while it is not open or listed. */
export interface Held<T extends ProjectItem = ProjectItem> { item: T; live: SbEntry | null }

/**
 * Match a project's things to the rows on the sidebar: by id, and a page whose tab was closed by its address, so a page opened
 * again is the same thing. A PDF is the same one pinned or not (`thingKey`). Each row answers for one item only.
 */
export function heldBy<T extends ProjectItem>(p: { items: readonly T[] }, entries: readonly SbEntry[]): Held<T>[] {
  const byKey = new Map(entries.map((e) => [keyOf(e), e] as const));
  const taken = new Set<string>();
  const out = p.items.map((item): Held<T> => {
    const live = byKey.get(itemKey(item)) ?? null;
    if (live) taken.add(keyOf(live));
    return { item, live };
  });
  const pdfs = out.filter((h) => !h.live && h.item.appId === READER_APP);
  if (pdfs.length) {
    const byThing = new Map(entries.flatMap((e) => (e.appId === READER_APP && !taken.has(keyOf(e)) ? [[thingKey(e), e] as const] : [])));
    for (const h of pdfs) {
      const e = byThing.get(thingKey(h.item));
      if (!e || taken.has(keyOf(e))) continue;
      h.live = e;
      taken.add(keyOf(e));
    }
  }
  const waiting = out.filter((h) => !h.live && h.item.kind === "tab" && h.item.url);
  if (!waiting.length) return out;
  const byUrl = new Map<string, SbEntry>();
  for (const e of entries) {
    if (e.kind !== "tab" || e.private || e.redacted || taken.has(keyOf(e))) continue;
    const u = pageUrl(e.url);
    if (u && !byUrl.has(u)) byUrl.set(u, e);
  }
  for (const h of waiting) {
    const e = byUrl.get(h.item.url ?? "");
    if (!e || taken.has(keyOf(e))) continue;
    h.live = e;
    taken.add(keyOf(e));
  }
  return out;
}

/** A project's things under one app. */
export interface Shelf { appId: string; held: Held[] }

/** The things by app, in the order each app first came in; open ones first (as their app orders them), then the rest, newest first. */
export function shelvesOf(held: readonly Held[], entries: readonly SbEntry[]): Shelf[] {
  const place = new Map(entries.map((e, i) => [keyOf(e), i] as const));
  const by = new Map<string, Held[]>();
  for (const h of held) { const l = by.get(h.item.appId); if (l) l.push(h); else by.set(h.item.appId, [h]); }
  return [...by].map(([appId, list]) => ({
    appId,
    held: [...list].sort((a, b) => {
      if (!a.live !== !b.live) return a.live ? -1 : 1;
      if (a.live && b.live) return (place.get(keyOf(a.live)) ?? 0) - (place.get(keyOf(b.live)) ?? 0);
      return b.item.addedAt - a.item.addedAt;
    }),
  }));
}

/** The band: how much of the project each app is. */
export interface Stripe { appId: string; n: number; color: string }
export function stripesOf(p: { items: readonly Pick<ProjectItem, "appId">[] }): Stripe[] {
  const by = new Map<string, number>();
  for (const i of p.items) by.set(i.appId, (by.get(i.appId) ?? 0) + 1);
  return [...by].map(([appId, n]) => ({ appId, n, color: appColor(appId) }));
}

/** The apps of a project: the ones its things bring, then the ones put in by hand. */
export const appsOf = (p: Pick<Project, "apps" | "items">): string[] => [...new Set([...p.items.map((i) => i.appId), ...p.apps])];

/** Is this row in the project, by id, or for a page by its address. */
export function holds(p: { items: readonly ProjectItem[] }, e: SbEntry): boolean {
  const k = thingKey(e);
  if (p.items.some((i) => thingKey(i) === k)) return true;
  const u = e.kind === "tab" ? pageUrl(e.url) : undefined;
  return !!u && p.items.some((i) => i.kind === "tab" && i.url === u);
}

/** The keys of the project's things this row stands for (its own, and any other of the same page). */
export function keysFor(p: Pick<Project, "items">, e: SbEntry): Set<string> {
  const k = thingKey(e), u = e.kind === "tab" ? pageUrl(e.url) : undefined;
  return new Set(p.items.filter((i) => thingKey(i) === k || (!!u && i.kind === "tab" && i.url === u)).map(itemKey));
}

/**
 * What the person has in front or opened since they came in, and has not put in the project: offered, never taken by itself.
 * `before` is what was already listed when they came in.
 */
export function outside(p: Pick<Project, "items">, entries: readonly SbEntry[], o: { before: ReadonlySet<string>; since: number }): SbEntry[] {
  return entries.filter((e) => canHold(e) && !holds(p, e)
    && (e.selected || (!o.before.has(keyOf(e)) && (e.openedAt ?? e.lastActiveAt ?? 0) >= o.since)));
}

/** The rows that are in none of `list`, in the order they are listed. A page counts by its address too. Runs come and go, so they are left out. */
export function looseOf(list: readonly Pick<Project, "items">[], entries: readonly SbEntry[]): SbEntry[] {
  const keys = new Set<string>(), urls = new Set<string>();
  for (const p of list) for (const i of p.items) { keys.add(thingKey(i)); if (i.kind === "tab" && i.url) urls.add(i.url); }
  return entries.filter((e) => {
    if (e.kind === "run" || keys.has(thingKey(e))) return false;
    const u = e.kind === "tab" && urls.size ? pageUrl(e.url) : undefined;
    return !u || !urls.has(u);
  });
}

// ---------------------------------------------------------------- edits (each returns the same state when nothing changed)

const put = (s: ProjectsState, id: string, f: (p: Project) => Project): ProjectsState => {
  let hit = false;
  const projects = s.projects.map((p) => { if (p.id !== id) return p; const n = f(p); if (n !== p) hit = true; return n; });
  return hit ? { ...s, projects } : s;
};

export interface Added { state: ProjectsState; added: ProjectItem[]; /** Left out because the project is full. */ full: number }
/** Put rows in. One that is there already (or may not go in) changes nothing. */
export function addRows(s: ProjectsState, id: string, rows: readonly SbEntry[], now: number): Added {
  const added: ProjectItem[] = [];
  let full = 0;
  const state = put(s, id, (p) => {
    let items = p.items;
    for (const e of rows) {
      const i = itemOf(e, now);
      if (!i || holds({ items }, e)) continue;
      if (items.length >= MAX_ITEMS) { full++; continue; }
      items = [...items, i];
      added.push(i);
    }
    return items === p.items ? p : { ...p, items };
  });
  return { state, added, full };
}
/** Note, or with no id forget, which copy of a thing the team has. */
export function noteShare(s: ProjectsState, id: string, key: string, shareId: string | undefined): ProjectsState {
  return put(s, id, (p) => ({ ...p, items: p.items.map((i) => { if (itemKey(i) !== key) return i; const { shareId: _, ...rest } = i; return shareId ? { ...rest, shareId } : rest; }) }));
}
export function removeItems(s: ProjectsState, id: string, keys: ReadonlySet<string>): ProjectsState {
  return put(s, id, (p) => { const items = p.items.filter((i) => !keys.has(itemKey(i))); return items.length === p.items.length ? p : { ...p, items }; });
}
/** Put things in that are not open, found by search. */
export function addItems(s: ProjectsState, id: string, found: readonly ProjectItem[]): Added {
  const added: ProjectItem[] = [];
  let full = 0;
  const state = put(s, id, (p) => {
    let items = p.items;
    for (const i of found) {
      if (hasItem({ items }, i)) continue;
      if (items.length >= MAX_ITEMS) { full++; continue; }
      items = [...items, i];
      added.push(i);
    }
    return items === p.items ? p : { ...p, items };
  });
  return { state, added, full };
}
/** Is this very thing in the project: the same id, or for a page the same address. */
export const hasItem = (p: Pick<Project, "items">, i: ProjectItem): boolean =>
  p.items.some((x) => thingKey(x) === thingKey(i) || (i.kind === "tab" && !!i.url && x.kind === "tab" && x.url === i.url));
/** Put removed things back where they were (Undo); one that came back meanwhile is left as it is. */
export function restoreItems(s: ProjectsState, id: string, was: readonly ProjectItem[]): ProjectsState {
  return put(s, id, (p) => {
    const have = new Set(p.items.map(thingKey));
    const back = was.filter((i) => !have.has(thingKey(i)));
    return back.length ? { ...p, items: [...p.items, ...back].sort((a, b) => a.addedAt - b.addedAt).slice(0, MAX_ITEMS) } : p;
  });
}
export const updateProject = (s: ProjectsState, id: string, patch: Partial<Pick<Project, "name" | "color" | "about" | "openedAt" | "env" | "envAsked" | "board">>): ProjectsState =>
  put(s, id, (p) => {
    const n: Project = { ...p, ...patch };
    n.name = cleanName(n.name) || p.name;
    if (!(PROJECT_COLORS as readonly string[]).includes(n.color)) n.color = p.color;
    const about = (n.about ?? "").trim().slice(0, MAX_ABOUT);
    if (about) n.about = about; else delete n.about;
    if (!n.env) delete n.env;
    if (!isOwnBoardId(n.board)) delete n.board;
    return (Object.keys({ ...p, ...n }) as (keyof Project)[]).every((k) => p[k] === n[k]) ? p : n;
  });
/** The two may ask each other: the person said so once (`on`), or took it back. */
export function pairProjects(s: ProjectsState, a: string, b: string, on: boolean): ProjectsState {
  if (a === b || !s.projects.some((p) => p.id === a) || !s.projects.some((p) => p.id === b)) return s;
  const with_ = (p: Project, other: string): Project => {
    const rest = (p.asks ?? []).filter((x) => x !== other), next = on ? [...rest, other].slice(-MAX_PROJECTS) : rest;
    const { asks: _, ...bare } = p;
    return next.length ? { ...bare, asks: next } : bare;
  };
  return put(put(s, a, (p) => with_(p, b)), b, (p) => with_(p, a));
}
export const paired = (a: Pick<Project, "id" | "asks">, b: Pick<Project, "id" | "asks">): boolean => !!a.asks?.includes(b.id) && !!b.asks?.includes(a.id);
export function toggleApp(s: ProjectsState, id: string, appId: string): ProjectsState {
  return put(s, id, (p) => p.apps.includes(appId) ? { ...p, apps: p.apps.filter((a) => a !== appId) }
    : p.apps.length >= MAX_APPS ? p : { ...p, apps: [...p.apps, appId] });
}
export const addProject = (s: ProjectsState, p: Project): ProjectsState => (s.projects.length >= MAX_PROJECTS || s.projects.some((x) => x.id === p.id) ? s : { ...s, projects: [...s.projects, p] });
export const deleteProject = (s: ProjectsState, id: string): ProjectsState => (s.projects.some((p) => p.id === id) ? { ...s, projects: s.projects.filter((p) => p.id !== id) } : s);

/** A name nothing here uses yet: "Untitled project", "Untitled project 2". */
export function freeName(list: readonly Pick<Project, "name">[], base = "Untitled project"): string {
  const taken = new Set(list.map((p) => p.name.toLowerCase()));
  for (let n = 1; ; n++) { const name = n === 1 ? base : `${base} ${n}`; if (!taken.has(name.toLowerCase())) return name; }
}

/** What a copy of a project is called where these are: its own name while that is free, else with a number that still fits. */
export const copyName = (named: readonly Pick<Project, "name">[], name: string): string =>
  freeName(named, named.some((p) => p.name.toLowerCase() === name.toLowerCase()) ? name.slice(0, MAX_NAME - 3).trim() : name);
/** A project as it goes to another workspace of the person: never the ids of what the team has, the team it belongs to, or whom it may ask. */
export interface Carried { name: string; color: string; about?: string; env?: ProjectEnv; apps: readonly string[]; pages: readonly ProjectItem[] }
/** A page as another workspace keeps it: its cleaned address and its name. No tab there has it yet, so it is known by its address. */
export function pageLink(i: ProjectItem, now: number): ProjectItem | null {
  const url = i.kind === "tab" ? pageUrl(i.url) : undefined;
  return url ? { appId: i.appId, id: `page:${url}`.slice(0, 2048), kind: "tab", title: clip(i.title, MAX_TITLE) || "Untitled", url, addedAt: now } : null;
}
/**
 * Put what came from another workspace in `into`, where only what is missing goes in, or make a project of it. Null when there is no
 * room for one more. A team's project that nothing is in yet is kept as the person's side of it. `named` is every project listed there.
 */
export function receiveProject(s: ProjectsState, c: Carried, o: { id: string; now: number; named: readonly Pick<Project, "name">[]; into?: Project }): { state: ProjectsState; id: string; name: string; /** Pages left out because it is full. */ full: number } | null {
  const known = o.into && s.projects.find((p) => p.id === o.into?.id);
  if (!known && s.projects.length >= MAX_PROJECTS) return null;
  const base: Project = known ?? (o.into ? { ...o.into, id: o.id, createdAt: o.now }
    : { id: o.id, name: copyName(o.named, c.name), color: c.color, apps: [], items: [], openedAt: o.now, createdAt: o.now });
  const next: Project = {
    ...base, apps: [...new Set([...base.apps, ...c.apps])].slice(0, MAX_APPS), openedAt: o.now,
    ...(!base.about && c.about ? { about: c.about } : {}), ...(!base.env && c.env ? { env: c.env } : {}),
  };
  const r = addItems(known ? put(s, base.id, () => next) : addProject(s, next), base.id, c.pages.flatMap((i) => pageLink(i, o.now) ?? []));
  return { state: r.state, id: base.id, name: o.into?.name ?? base.name, full: r.full };
}

/**
 * Follow what is open: a thing's name, and where its tab is now, so it opens later on the last page. A row whose words are hidden
 * (Presenting, locked, private) says nothing. The same list when nothing changed.
 */
export function followItems<T extends ProjectItem>(list: readonly T[], entries: readonly SbEntry[]): readonly T[] {
  let changed = false;
  const items = heldBy({ items: list }, entries).map(({ item, live }) => {
    if (!live || live.private || live.redacted) return item;
    const page = item.kind === "tab" ? pageUrl(live.url) : undefined;
    // A tab on a page that can't be kept (blank, one of Mini's own) goes on standing for the last one that could.
    const title = item.kind === "tab" && !page ? item.title : clip(live.title, MAX_TITLE) || item.title;
    const url = page ?? item.url;
    if (title === item.title && url === item.url && live.id === item.id) return item;
    changed = true;
    return { ...item, id: live.id, title, ...(url ? { url } : {}) };
  });
  return changed ? items : list;
}
/**
 * The same for every project's things. `names` is false while someone else may be looking, when titles can be
 * stand-ins.
 */
export function followLive(s: ProjectsState, entries: readonly SbEntry[], names: boolean): ProjectsState {
  if (!names) return s;
  let next = s;
  for (const p of s.projects) {
    if (!p.items.length) continue;
    const items = followItems(p.items, entries);
    if (items !== p.items) next = put(next, p.id, (x) => ({ ...x, items: [...items] }));
  }
  return next;
}

/** What an app said its things are called now, by their keys, wherever they are. */
export function followNames(s: ProjectsState, names: ReadonlyMap<string, string>): ProjectsState {
  let next = s;
  for (const p of s.projects) {
    const items = p.items.map((i) => { const title = clip(names.get(itemKey(i)) ?? "", MAX_TITLE); return title && title !== i.title ? { ...i, title } : i; });
    if (items.some((i, n) => i !== p.items[n])) next = put(next, p.id, (x) => ({ ...x, items }));
  }
  return next;
}

// ---------------------------------------------------------------- files that are renamed or moved

const leafOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
/** The longest id that is read back from storage. */
const MAX_ID = 2048;

/** `i` after `from` became `to`, or `i` itself when it is not that file, that folder or something in it. */
function movedItem(i: ProjectItem, from: string, to: string): ProjectItem {
  if (i.appId !== FILES_APP && i.appId !== READER_APP && i.appId !== EDITOR_APP) return i;
  const prefix = i.appId !== EDITOR_APP && i.id.startsWith(OPEN_PREFIX) ? OPEN_PREFIX : "";
  // Files has rows only for `open:` ids; a folder's ends with "/".
  if (i.appId === FILES_APP && !prefix) return i;
  const slash = i.appId === FILES_APP && i.id.endsWith("/") ? "/" : "";
  const was = i.id.slice(prefix.length, i.id.length - slash.length);
  if (was !== from && !was.startsWith(`${from}/`)) return i;
  const path = to + was.slice(from.length), id = prefix + path + slash;
  if (id.length > MAX_ID) return i;
  // A name the person or the PDF gave stays. The Editor adds the folder to a name that two open files share.
  const title = i.title === clip(leafOf(was), MAX_TITLE) ? leafOf(path)
    : i.title === clip(`${leafOf(was)} · ${folderOf(was)}`, MAX_TITLE) ? [leafOf(path), folderOf(path)].filter(Boolean).join(" · ") : null;
  return { ...i, id, ...(title ? { title: clip(title, MAX_TITLE) } : {}) };
}

/**
 * The person renamed or moved `from` to `to` in Files (workspace paths): every project's pointers to it go along, a folder's with all
 * that is in it. One that lands on a thing the project has already is that thing.
 */
export function followMoves(s: ProjectsState, from: string, to: string): ProjectsState {
  if (!from || !to || from === to) return s;
  let next = s;
  for (const p of s.projects) {
    const items = p.items.map((i) => movedItem(i, from, to));
    if (items.every((i, n) => i === p.items[n])) continue;
    const have = new Set(items.filter((i, n) => i === p.items[n]).map(thingKey));
    next = put(next, p.id, (x) => ({ ...x, items: items.filter((i, n) => { if (i === p.items[n]) return true; const k = thingKey(i); return !have.has(k) && !!have.add(k); }) }));
  }
  return next;
}

// ---------------------------------------------------------------- the team's projects

export interface TeamProject { id: string; name: string }
export const teamId = (id: string) => `team:${id}`;
/** A project's name in what is kept about it elsewhere (a set of widgets): the same before and after the person puts the first thing in a team's one. */
export const placeKey = (p: Pick<Project, "id" | "team">): string => (p.team ? teamId(p.team) : p.id);
/** A team's project keeps answering to the id it had before the person put the first thing in it, so a panel that is open stays open. */
export const byId = (list: readonly Project[], id: string): Project | undefined => list.find((p) => p.id === id) ?? list.find((p) => !!p.team && teamId(p.team) === id);
/**
 * Every project of the workspace: the person's, and the team's own projects, which are there without being made. A team project
 * the person has put things in is one row, named as the team names it. One the team removed stays as the person's own, so
 * nothing they grouped is lost. Newest opened first; ones never opened keep the order they come in.
 */
export function listProjects(s: ProjectsState, team: readonly TeamProject[]): Project[] {
  const names = new Map(team.map((t) => [t.id, t.name] as const));
  const mine = s.projects.map((p) => {
    if (!p.team) return p;
    const name = names.get(p.team);
    if (name === undefined) { const { team: _gone, ...own } = p; return own; }
    return name === p.name ? p : { ...p, name };
  });
  const have = new Set(s.projects.map((p) => p.team).filter(Boolean));
  const bare = team.filter((t) => !have.has(t.id)).map((t, i): Project => ({
    id: teamId(t.id), name: t.name, color: PROJECT_COLORS[i % PROJECT_COLORS.length] ?? PROJECT_COLORS[0], apps: [], items: [], team: t.id, openedAt: 0, createdAt: 0,
  }));
  return [...mine, ...bare].sort((a, b) => b.openedAt - a.openedAt);
}

// ---------------------------------------------------------------- words

/** What one and several of a kind are called; anything else is named by its app. */
export const NOUN: Partial<Record<EntryKind, [string, string]>> = { tab: ["page", "pages"], chat: ["chat", "chats"], session: ["session", "sessions"], task: ["task", "tasks"] };
/** "4 pages, 2 in Notes": what is inside, for a row's tooltip and for assistive technology. */
export function insideWords(p: Pick<Project, "items">, appName: (id: string) => string): string {
  if (!p.items.length) return "empty";
  return stripesOf(p).map(({ appId, n }) => {
    const kind = p.items.find((i) => i.appId === appId)?.kind;
    const w = kind && NOUN[kind];
    return w ? `${n} ${w[n === 1 ? 0 : 1]}` : `${n} in ${appName(appId)}`;
  }).join(", ");
}
/** Things named in what the Agent is handed about a project. */
export const BRIEF_ITEMS = 60;
/**
 * A project in words, for the Agent when the person asks about it: its name, what it is for, and what is in it by name, a page with
 * its address. Never what a thing says inside: that is read by asking for it, each under its own app's permissions. Events are left out.
 */
export function briefOf(all: Pick<Project, "name" | "about" | "items" | "env">, appName: (id: string) => string): string {
  const p = withoutEvents(all);
  const what = (i: ProjectItem) => `- ${NOUN[i.kind]?.[0].replace(/^./, (c) => c.toUpperCase()) ?? appName(i.appId)}: ${i.title}${i.url ? ` (${i.url})` : ""}`;
  const more = p.items.length - BRIEF_ITEMS;
  return [`Project: ${p.name}`, ...(p.about ? [`What it is for: ${p.about}`] : []), ...(p.env ? envWords(p.env) : []),
    ...(p.items.length ? ["In it, by name only:", ...p.items.slice(0, BRIEF_ITEMS).map(what)] : ["Nothing is in it yet."]), ...(more > 0 ? [`and ${more} more`] : [])].join("\n");
}
/** What a thing is called while its name may not be shown. */
export const maskedTitle = (i: Pick<ProjectItem, "kind">): string => (i.kind === "tab" ? "A page" : i.kind === "chat" ? "A chat" : i.kind === "session" ? "A session" : i.kind === "task" ? "A task" : "An item");

// ---------------------------------------------------------------- storage

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const KINDS: readonly string[] = ["tab", "task", "session", "chat", "item"];
const PROJECT_ID = /^(?:pj_[a-z0-9]{8})$/;

export function parseItem(v: unknown): ProjectItem | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const appId = str(o.appId, 200), id = str(o.id, 2048);
  if (!appId || !id || !KINDS.includes(o.kind as string)) return null;
  const url = pageUrl(typeof o.url === "string" ? o.url : undefined);
  if (o.kind === "tab" && !url) return null;
  return { appId, id, kind: o.kind as EntryKind, title: clip(typeof o.title === "string" ? o.title : "", MAX_TITLE) || "Untitled", ...(url ? { url } : {}), addedAt: time(o.addedAt), ...(str(o.place, 200) ? { place: o.place as string } : {}), ...(str(o.shareId, 100) ? { shareId: o.shareId as string } : {}) };
}
function parseProject(v: unknown): Project | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = str(o.id, 40), name = cleanName(typeof o.name === "string" ? o.name : "");
  if (!id || !PROJECT_ID.test(id) || !name) return null;
  const seen = new Set<string>();
  const items = (Array.isArray(o.items) ? o.items : []).flatMap((x) => { const i = parseItem(x); if (!i || seen.has(itemKey(i))) return []; seen.add(itemKey(i)); return [i]; }).slice(0, MAX_ITEMS);
  const asks = [...new Set((Array.isArray(o.asks) ? o.asks : []).filter((x): x is string => typeof x === "string" && PROJECT_ID.test(x) && x !== id))].slice(0, MAX_PROJECTS);
  const apps = [...new Set((Array.isArray(o.apps) ? o.apps : []).filter((a): a is string => !!str(a, 200)))].slice(0, MAX_APPS);
  const about = typeof o.about === "string" ? o.about.trim().slice(0, MAX_ABOUT) : "";
  const team = str(o.team, 200), env = readEnv(o.env);
  return {
    id, name, color: (PROJECT_COLORS as readonly unknown[]).includes(o.color) ? (o.color as string) : PROJECT_COLORS[0], ...(about ? { about } : {}), apps, items,
    ...(team ? { team } : {}), ...(env ? { env } : {}), ...(o.envAsked === true ? { envAsked: true as const } : {}), ...(isOwnBoardId(o.board) ? { board: o.board } : {}), ...(asks.length ? { asks } : {}), openedAt: time(o.openedAt), createdAt: time(o.createdAt),
  };
}

export interface Parsed { state: ProjectsState; /** Saved by a newer Mini, or damaged: read as empty and never written over. */ keep: boolean }
/** Read what was saved. A project that does not read is left out without losing the others. */
export function parseProjects(raw: string | null | undefined): Parsed {
  if (!raw) return { state: emptyProjects(), keep: false };
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return { state: emptyProjects(), keep: true }; }
  const o = v as { v?: unknown; projects?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== PROJECTS_VERSION || !Array.isArray(o.projects)) return { state: emptyProjects(), keep: true };
  const ids = new Set<string>(), boards = new Set<string>();
  const projects = o.projects.flatMap((x) => {
    const p = parseProject(x);
    if (!p || ids.has(p.id)) return [];
    ids.add(p.id);
    // A board is one project's, so what is told while it is open is never another's.
    if (p.board && boards.has(p.board)) delete p.board;
    if (p.board) boards.add(p.board);
    return [p];
  }).slice(0, MAX_PROJECTS);
  return { state: { v: PROJECTS_VERSION, projects }, keep: false };
}
export const serializeProjects = (s: ProjectsState): string => JSON.stringify(s);
