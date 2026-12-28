// Projects (labs.projects, docs/design/projects.md), the shell's side: the projects of the active workspace, the one this window is
// in, and what the sidebar and the palette do with them. The pure model is state/projects.ts.
//
// Storage: `localStorage["mini.projects.v1." + workspace]`, on this device only and out of reach of every app and of the Agent (a
// project is a list of what the person has open). An edit is written at once; the names and addresses that follow open things are
// written 600 ms after the last change, by the window with the focus. Other windows follow with the `storage` event. The project a
// window is in lives in `sessionStorage`, so two windows can be in different ones. Turning the lab off hides all of it and
// changes nothing that is saved. A file from a newer Mini, or one that does not read, is never written over.
import * as MINI from "@mini/types/appIds";
import type { Context, ContextsTree } from "@mini/types";
import type { ProjectEnv } from "@mini/types/projectEnv";
import { isPickId } from "@mini/types/projectPick";
import { ENV_APPS } from "./projectEnv";
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import { announce } from "./announce";
import { audienceContext } from "./audience";
import { BUILDER_APP } from "./builderHook";
import { carryPlaces } from "./carryApp";
import { sameContext } from "./contextSwitch";
import { glanceAudience } from "./glanceSafeStore";
import { labProjectEvents, labProjects, labsKnown } from "./labSignals";
import { openUrl } from "./openUrl";
import { CANVAS_APP } from "./projectBoard";
import {
  addItems, addProject, addRows, briefOf, byId, canHold, cleanName, deleteProject, emptyProjects, FILES_APP, followLive, freeName, holds, itemKey, keysFor, listProjects, looseOf, placeKey, teamId, MAX_PROJECTS, MAX_TITLE, newProjectId, nextColor, noteShare, OPEN_PREFIX, paired, pairProjects, followMoves, followNames,
  outside, parseProjects, receiveProject, removeItems, restoreItems, serializeProjects, toggleApp, updateProject, withoutEvents,
  type Carried, type Project, type ProjectItem, type ProjectsState, type TeamProject,
} from "./projects";
import { isOf, isOfAny, takeSessionsOut } from "./projectSessions";
import { appName, entries } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";
import { activeContext, activeWorkspaceId, appById, contextFor, contexts, openCore, openView, switchContext, toast } from "./store";

export const PROJECTS_KEY = "mini.projects.v1";
export const CURRENT_PROJECT_KEY = "mini.projects.cur";
export const FOLLOW_DELAY = 600;
export const UNDO_MS = 10_000;
/** How long something made from inside a project (New tab, New note) is waited for, so it goes in once it is there. */
export const MADE_MS = 10 * 60_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const session = typeof sessionStorage === "undefined" ? undefined : sessionStorage;
export const projectsKey = (ws: string) => `${PROJECTS_KEY}.${ws || "default"}`;

function read(ws: string) {
  try { return parseProjects(local?.getItem(projectsKey(ws))); } catch { return { state: emptyProjects(), keep: false }; }
}
function readCurrent(ws: string): string | null {
  try {
    const v = JSON.parse(session?.getItem(CURRENT_PROJECT_KEY) ?? "null") as { ws?: unknown; id?: unknown } | null;
    return v && v.ws === ws && typeof v.id === "string" ? v.id : null;
  } catch { return null; }
}

// ---------------------------------------------------------------- signals

let loadedWs = activeWorkspaceId.peek();
const first = read(loadedWs);
export const projectsState = signal<ProjectsState>(first.state);
/** What is saved can't be read here (a newer Mini wrote it, or it is damaged): it is left as it is and nothing is changed. */
export const projectsLocked = signal(first.keep);
const currentId = signal<string | null>(readCurrent(loadedWs));

/** The team's own projects in this workspace (Portal); none in a personal one. */
export const teamProjects = computed<TeamProject[]>(() => teamProjectsAt(contexts.value, activeContext.value));
function teamProjectsAt(t: ContextsTree | null | undefined, at: Context | null | undefined): TeamProject[] {
  if (!t || !at?.account) return [];
  const list = t.accounts.find((a) => a.id === at.account)?.orgs.flatMap((o) => o.workspaces).find((w) => w.id === at.workspace)?.projects;
  return Array.isArray(list) ? list.map((p) => ({ id: p.id, name: p.name })) : [];
}
/** Every project of the workspace, the one opened last first. Empty with the lab off. Events are in it only with their own lab on, and stay saved without it. */
export const projects = computed<Project[]>(() => {
  if (!labProjects.value) return [];
  const list = listProjects(projectsState.value, teamProjects.value);
  return labProjectEvents.value ? list : list.map(withoutEvents);
});
/** The project this window is in, or null. */
export const currentProject = computed<Project | null>(() => projects.value.find((p) => p.id === currentId.value) ?? null);
/**
 * The project the person is in, by `placeKey`: the sidebar's, else the team's space the whole window is in. Null in none, undefined
 * while it is not known yet (Mini is starting), which is not the same as having left.
 */
export const placeNow = computed<string | null | undefined>(() => {
  if (!labsKnown.value || !contexts.value) return undefined;
  const p = currentProject.value, space = activeContext.value?.project;
  return p ? placeKey(p) : space ? teamId(space) : null;
});
/** The projects a person can be in here, by `placeKey`: the sidebar's, and the team's without the lab. */
export const places = computed<{ key: string; name: string }[]>(() =>
  labProjects.value ? projects.value.map((p) => ({ key: placeKey(p), name: p.name })) : teamProjects.value.map((t) => ({ key: teamId(t.id), name: t.name })));
export const placeName = (key: string | undefined): string | undefined => places.value.find((p) => p.key === key)?.name;
/** The place for what is in no project: kept as the window's project under a name no project has. */
const LOOSE = "loose";
/** This window shows what is in no project. */
export const inLoose = computed(() => labProjects.value && !projectsLocked.value && currentId.value === LOOSE);
/** What the sidebar lists that is in no project. Empty with the lab off. */
export const looseRows = computed<SbEntry[]>(() => (labProjects.value && !projectsLocked.value ? looseOf(projects.value, entries.value).filter((e) => !isOfAny(e)) : []));
export function enterLoose() { if (!labProjects.peek()) return; setCurrent(LOOSE); announce("Showing what is not in a project"); }
/** Nobody else may be looking: names of things that are not open can be shown, and the names of open ones noted. */
export const onlyYou = computed(() => { const a = audienceContext.value; return !a.locked && !a.presenting && glanceAudience.value === "you"; });
/** When this window came into the project, and what was listed then: anything opened after is offered to it. A new value each time it
 *  comes in, and none when it starts again inside one. */
export const entered = signal<{ since: number; before: ReadonlySet<string> }>({ since: Date.now(), before: new Set() });
/** Offered things the person said no to, for as long as this window stays in the project. */
const passed = signal<ReadonlySet<string>>(new Set());
/** What is in front or was opened since, and is not in the project yet. */
export const offeredRows = computed<SbEntry[]>(() => {
  const p = currentProject.value;
  return p && !projectsLocked.value ? outside(p, entries.value, entered.value).filter((e) => !passed.value.has(keyOf(e)) && !isOfAny(e)) : [];
});

/** The panel that adds rows to projects (frame/sidebar/ProjectPanels.tsx), and where it opens. */
export const projectPick = signal<{ rows: readonly SbEntry[]; x: number; y: number } | null>(null);
/** What an app's own list is dragging, for a project to take (frame/projectPickFrames.ts). Good only for a drag with `CARRY_MARK` on it. */
export const projectCarry = signal<readonly SbEntry[]>([]);
/** The project whose name is being typed. */
export const renamingProject = signal<string | null>(null);

// ---------------------------------------------------------------- persistence

let followTimer: ReturnType<typeof setTimeout> | undefined;
let saidFull = false;
function write() {
  clearTimeout(followTimer);
  followTimer = undefined;
  if (projectsLocked.peek()) return;
  try { local?.setItem(projectsKey(loadedWs), serializeProjects(projectsState.peek())); saidFull = false; } catch {
    if (!saidFull) toast("This change to your projects is not saved, because Mini's storage on this device is full.", { icon: "warn" });
    saidFull = true;
  }
}
export function flushProjects() { if (followTimer) write(); }

/** An edit by the person: kept at once. False when nothing changed. */
function commit(next: ProjectsState): boolean {
  if (projectsLocked.peek()) { toast("These projects were saved by a newer Mini. Update Mini to change them.", { icon: "warn" }); return false; }
  if (next === projectsState.peek()) return false;
  projectsState.value = next;
  write();
  return true;
}
function setCurrent(id: string | null) {
  currentId.value = id;
  try { session?.setItem(CURRENT_PROJECT_KEY, JSON.stringify({ ws: loadedWs, id })); } catch { /* private mode */ }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== projectsKey(loadedWs)) return;
    clearTimeout(followTimer);
    followTimer = undefined;
    const r = read(loadedWs);
    batch(() => { projectsState.value = r.state; projectsLocked.value = r.keep; });
  });
  window.addEventListener("pagehide", flushProjects);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushProjects(); });
}

// A workspace switch loads that workspace's projects, and leaves the project this window was in.
effect(() => {
  const ws = activeWorkspaceId.value;
  if (ws === loadedWs) return;
  flushProjects();
  // The first workspace known after a start is the one this window was in before it.
  const starting = loadedWs === "";
  loadedWs = ws;
  const r = read(ws);
  making = [];
  batch(() => {
    projectsState.value = r.state; projectsLocked.value = r.keep; projectPick.value = null; projectCarry.value = []; renamingProject.value = null;
    if (starting) currentId.value = readCurrent(ws); else setCurrent(null);
  });
});

// What is open is followed: names, addresses, and the new id of a page that was opened again.
effect(() => {
  if (!labProjects.value || projectsLocked.value) return;
  const rows = entries.value;
  if (!onlyYou.value) return;
  const s = projectsState.peek();
  if (!s.projects.some((p) => p.items.length)) return;
  if (typeof document !== "undefined" && !document.hasFocus()) return;
  const next = followLive(s, rows, true);
  if (next === s) return;
  projectsState.value = next;
  if (!followTimer) followTimer = setTimeout(write, FOLLOW_DELAY);
});

/**
 * The person renamed or moved a file or folder of `ws` in Files: the projects of that workspace go on pointing at it, all of them.
 * Another workspace's are changed where they are kept, never in what this window shows. Nothing is said: Files has said it.
 */
export function followFileMove(ws: string, from: string, to: string): boolean {
  if (!labProjects.peek() || !ws) return false;
  if (ws === loadedWs) {
    const next = followMoves(projectsState.peek(), from, to);
    return !projectsLocked.peek() && next !== projectsState.peek() && commit(next);
  }
  const was = read(ws), next = followMoves(was.state, from, to);
  if (was.keep || next === was.state) return false;
  try { local?.setItem(projectsKey(ws), serializeProjects(next)); return true; } catch { return false; }
}

/** Change the projects of any workspace: this window's as an edit, another's where they are kept. False when nothing changed. */
function changeIn(ws: string, change: (s: ProjectsState) => ProjectsState): boolean {
  if (!labProjects.peek() || !ws) return false;
  if (ws === loadedWs) return !projectsLocked.peek() && commit(change(projectsState.peek()));
  const was = read(ws), next = change(was.state);
  if (was.keep || next === was.state) return false;
  try { local?.setItem(projectsKey(ws), serializeProjects(next)); return true; } catch { return false; }
}
/** The person's own projects of any workspace, the one opened last first. None with the lab off, or while someone else may be looking. */
export function projectsIn(ws: string): Project[] {
  if (!labProjects.peek() || !onlyYou.peek() || !ws) return [];
  const { state, keep } = ws === loadedWs ? { state: projectsState.peek(), keep: projectsLocked.peek() } : read(ws);
  return keep ? [] : [...state.projects].sort((a, b) => b.openedAt - a.openedAt);
}
const filesItem = (path: string, dir: boolean): ProjectItem => ({ appId: FILES_APP, id: `${OPEN_PREFIX}${path}${dir ? "/" : ""}`, kind: "item", title: path.slice(path.lastIndexOf("/") + 1).slice(0, MAX_TITLE), addedAt: Date.now() });
/** Files copied into `ws` go in one of its projects (frame/placeCopyFrames.ts). False when some could not. */
export function addFilesIn(ws: string, id: string, files: readonly { path: string; kind: "file" | "dir" }[]): boolean {
  const good = files.map((f) => filesItem(f.path, f.kind === "dir")).filter((i) => isPickId(i.id));
  let went = 0;
  return changeIn(ws, (s) => { const r = addItems(s, id, good); went = r.added.length; return r.state; }) && went === files.length;
}
/** An Undo put them in Trash there: their project does not point at them any more. */
export function takeFilesOut(ws: string, id: string, paths: readonly string[]): boolean {
  return changeIn(ws, (s) => removeItems(s, id, new Set(paths.flatMap((p) => [itemKey(filesItem(p, false)), itemKey(filesItem(p, true))]))));
}
/** What things are called now, by their keys, as their app said it (state/projectEventsStore.ts). Nothing is said of it. */
export function nameItems(names: ReadonlyMap<string, string>) {
  if (labProjects.peek() && !projectsLocked.peek()) commit(followNames(projectsState.peek(), names));
}

// ---------------------------------------------------------------- things made from inside a project

interface Making { project: string; appId: string; before: ReadonlySet<string>; until: number; row?: string; seen?: boolean; say?: boolean }
let making: Making[] = [];
/**
 * The next thing `appId` lists goes in the project: the person pressed New tab or New note inside it. Call it before the app is asked.
 * With `id`, that very thing, once the app answered with it. `say`: it was made in the app, not from the sidebar, so the person is told
 * where it went, with an Undo.
 */
export function expectMade(project: string, appId: string, id?: string, say = false) {
  making = [...making.filter((m) => m.appId !== appId || (say && m.say)), { project, appId, before: new Set(entries.peek().filter((e) => e.appId === appId).map(keyOf)), until: Date.now() + MADE_MS, ...(id ? { row: keyOf({ appId, id }) } : {}), ...(say ? { say } : {}) }];
  if (id) takeMade(entries.peek()); // it may be listed already
}
function takeMade(rows: readonly SbEntry[]) {
  if (!making.length) return;
  const now = Date.now();
  const left: Making[] = [];
  for (const m of making) {
    if (now > m.until) continue;
    const row = rows.find((e) => e.appId === m.appId && (m.row ? keyOf(e) === m.row : !m.before.has(keyOf(e)) && e.kind !== "run"));
    if (!row) { if (!m.seen) left.push(m); continue; } // seen and gone: it was closed again
    if (row.private || row.redacted) continue;
    // A new tab has no page yet: wait for the one the person goes to.
    if (!canHold(row)) { left.push({ ...m, row: keyOf(row), seen: true }); continue; }
    // It may be there already: a board made with the project's own plus is not said twice.
    if (m.say) { const p = find(m.project); if (p && !holds(p, row)) untracked(() => addToProject(p.id, [row])); continue; }
    // A team's project nothing was put in yet is saved by its first thing.
    const target = ownProject(m.project);
    if (!target) continue;
    const r = addRows(projectsState.peek(), target, [row], now);
    if (r.added.length) commit(r.state);
  }
  making = left;
}
effect(() => {
  if (!labProjects.value) return; // with the lab off nothing here reads the sidebar, not even at start
  takeMade(entries.value);
});

// ---------------------------------------------------------------- actions

const find = (id: string) => byId(projects.peek(), id);
const things = (n: number) => (n === 1 ? "1 thing" : `${n} things`);
const named = (rows: readonly SbEntry[]) => (rows.length === 1 ? rows[0]?.title : things(rows.length));

/** A team's project the person has put nothing in is not saved yet: this saves it and answers the id to use. */
export function ownProject(id: string): string | null {
  const p = find(id);
  if (!p) return null;
  if (!p.team || projectsState.peek().projects.some((x) => x.id === p.id)) return p.id;
  if (projectsState.peek().projects.length >= MAX_PROJECTS) { full(); return null; }
  const mine: Project = { ...p, id: newProjectId(), createdAt: Date.now() };
  if (!commit(addProject(projectsState.peek(), mine))) return null;
  if (currentId.peek() === id) setCurrent(mine.id);
  return mine.id;
}
const full = () => toast(`A workspace holds up to ${MAX_PROJECTS} projects. Delete one to make room.`, { icon: "warn" });

export function enterProject(id: string) {
  const p = find(id);
  if (!p) return;
  if (currentId.peek() !== p.id) batch(() => {
    entered.value = { since: Date.now(), before: new Set(entries.peek().map(keyOf)) };
    passed.value = new Set();
    setCurrent(p.id);
  });
  // Only noted for a project that is saved: looking at a team's project keeps nothing.
  if (projectsState.peek().projects.some((x) => x.id === p.id) && !projectsLocked.peek()) commit(updateProject(projectsState.peek(), p.id, { openedAt: Date.now() }));
  announce(`In ${p.name}`);
}
export function leaveProject() {
  const p = currentProject.peek();
  setCurrent(null);
  if (p) announce(`Left ${p.name}`);
}

/** A new project, with `rows` in it. Answers its id. */
export function newProject(rows: readonly SbEntry[] = [], o: { name?: string; enter?: boolean; rename?: boolean } = {}): string | null {
  const s = projectsState.peek();
  if (s.projects.length >= MAX_PROJECTS) { full(); return null; }
  const now = Date.now();
  const p: Project = { id: newProjectId(), name: cleanName(o.name ?? "") || freeName(projects.peek()), color: nextColor(s.projects), apps: [], items: [], openedAt: now, createdAt: now };
  const r = addRows(addProject(s, p), p.id, rows, now);
  if (!commit(r.state)) return null;
  if (o.enter) enterProject(p.id);
  if (o.rename) renamingProject.value = p.id;
  announce(r.added.length ? `Made ${p.name} with ${things(r.added.length)}` : `Made ${p.name}`);
  return p.id;
}

/** Put rows in a project, with an Undo. Says so when none could go in. */
export function addToProject(id: string, rows: readonly SbEntry[], o: { quiet?: boolean } = {}): boolean {
  const target = ownProject(id);
  if (!target) return false;
  const p = find(target);
  const r = addRows(projectsState.peek(), target, p ? rows.filter((e) => !isOf(p, e)) : rows, Date.now());
  if (r.full) toast(`${p?.name ?? "This project"} is full. ${things(r.full)} did not go in.`, { icon: "warn" });
  if (!r.added.length) {
    if (!r.full) toast(rows.some(canHold) ? `Already in ${p?.name}.` : rows.some((e) => e.private || e.redacted || (e.kind === "tab" && e.subtitle === "Private")) ? "Private tabs never go in a project." : "Open a page in this tab first, then add it.", { icon: "folder" });
    return false;
  }
  commit(r.state);
  const text = `Added ${r.added.length === 1 ? named(rows.filter((e) => canHold(e))) : things(r.added.length)} to ${p?.name}.`;
  announce(text);
  if (!o.quiet) toast(`Added to ${p?.name}.`, { icon: "folder", action: "Undo", undo: true, onAction: () => { commit(removeItems(projectsState.peek(), target, new Set(r.added.map(itemKey)))); } });
  return true;
}

/** Put things found by search in a project. They need not be open. */
export function addFound(id: string, found: readonly ProjectItem[]): boolean {
  const target = ownProject(id);
  if (!target) return false;
  const r = addItems(projectsState.peek(), target, found);
  if (r.full) toast(`${find(target)?.name ?? "This project"} is full.`, { icon: "warn" });
  if (!r.added.length || !commit(r.state)) return false;
  announce(`Added ${r.added.length === 1 ? r.added[0]?.title : things(r.added.length)}`);
  return true;
}
/** The projects saved for another workspace of the person, the one opened last first. None with the lab off, or where the file can't be read. */
export function projectsOf(ws: string): Project[] {
  if (!labProjects.peek()) return [];
  const saved = read(ws);
  return saved.keep ? [] : listProjects(saved.state, []);
}
/** Change the projects of any workspace of the person, in that workspace's own file. `f` answers what they are after it, or null for no change. False when the file can't be read or written. */
function changeOf(ws: string, f: (s: ProjectsState) => ProjectsState | null): boolean {
  const here = ws === loadedWs;
  if (here) flushProjects();
  const saved = read(ws);
  if (saved.keep) return false;
  const next = f(saved.state);
  if (!next || next === saved.state) return true;
  try { local?.setItem(projectsKey(ws), serializeProjects(next)); } catch { return false; }
  if (here) projectsState.value = next;
  return true;
}
/** Put a thing in a project of another workspace. False when it is not in it after: the file can't be read, or the project is full or gone. */
export function addToProjectOf(ws: string, projectId: string, item: ProjectItem): boolean {
  let inside = false;
  return changeOf(ws, (s) => {
    if (!s.projects.some((p) => p.id === projectId)) return null;
    const r = addItems(s, projectId, [item]);
    inside = !r.full;
    return r.state;
  }) && inside;
}
/** And out again, when an Undo took the thing away there. */
export const takeFromProjectOf = (ws: string, projectId: string, item: Pick<ProjectItem, "appId" | "id">): boolean => changeOf(ws, (s) => removeItems(s, projectId, new Set([itemKey(item)])));
/** The project that is being copied to another workspace (frame/CarryProject.tsx). */
export const carrySheet = signal<string | null>(null);
/** There is another workspace to copy a project to, and nobody else looking. */
export const canCarryProject = computed(() => labProjects.value && onlyYou.value && !projectsLocked.value && carryPlaces(contexts.value, activeContext.value?.workspace).length > 0);
/** The projects of another workspace, the team's own among them, and why none can be made there. */
export function projectsThere(at: Context): { projects: Project[]; locked: boolean; full: boolean } {
  const saved = read(at.workspace);
  return { projects: saved.keep ? [] : listProjects(saved.state, teamProjectsAt(contexts.peek(), at)), locked: saved.keep, full: saved.state.projects.length >= MAX_PROJECTS };
}
/** Put a project in another workspace: as one more, or into `into`. Null when it could not be kept there, and then nothing changed. */
export function carryProjectTo(at: Context, what: Carried, into?: string): { id: string; name: string; full: number } | null {
  const named = projectsThere(at).projects, target = into === undefined ? undefined : byId(named, into);
  if (into !== undefined && !target) return null;
  let done: ReturnType<typeof receiveProject> = null;
  const kept = changeOf(at.workspace, (s) => { done = receiveProject(s, what, { id: newProjectId(), now: Date.now(), named, ...(target ? { into: target } : {}) }); return done && (done as { state: ProjectsState }).state; });
  return kept ? done : null;
}
/** Go to a project of another workspace. */
export async function openProjectIn(at: Context, id: string): Promise<void> {
  await switchContext(at);
  if (!sameContext(at, activeContext.peek())) return; // a later switch won
  enterProject(id);
}
/** The project in words for the Agent, or null while someone else may be looking. */
export const projectBrief = (p: Project): string | null => (onlyYou.peek() ? briefOf(find(p.id) ?? p, appName) : null); // as it is kept, without what is only drawn in it

/** Things of the open project the team can open, by key (state/projectShareStore.ts keeps it). */
export const sharedKeys = signal<ReadonlySet<string>>(new Set());
/** Note which copy of a thing the team has. */
export const setShareOf = (id: string, key: string, shareId: string | undefined) => { commit(noteShare(projectsState.peek(), id, key, shareId)); };

/** Take things out of a project. They stay open, and stay in their app. */
export function removeFromProject(id: string, keys: ReadonlySet<string>) {
  const p = find(id);
  const was = p?.items.filter((i) => keys.has(itemKey(i))) ?? [];
  const still = p?.id === currentId.peek() && was.some((i) => sharedKeys.peek().has(itemKey(i)));
  if (!p || (was.length > 0 && !commit(removeItems(projectsState.peek(), p.id, keys)))) return;
  const putBack = takeSessionsOut(p, keys);
  if (!was.length && !putBack) return;
  announce(`Taken out of ${p.name}`);
  toast(still ? `Taken out of ${p.name}. Your team can still open it, until you stop sharing it.` : `Taken out of ${p.name}. Nothing was closed.`, { icon: "folder", ttl: UNDO_MS, action: "Undo", undo: true, onAction: () => { if (was.length) commit(restoreItems(projectsState.peek(), p.id, was)); putBack?.(); } });
}
export const removeRow = (id: string, e: SbEntry) => { const p = find(id); if (p) removeFromProject(id, new Set([...keysFor(p, e), keyOf(e)])); };
export const inProject = (p: Project, e: SbEntry): boolean => holds(p, e) || isOf(p, e);

export function passOver(e: SbEntry) { passed.value = new Set([...passed.peek(), keyOf(e)]); }

export function editProject(id: string, patch: Parameters<typeof updateProject>[2]): boolean {
  const target = ownProject(id);
  return !!target && commit(updateProject(projectsState.peek(), target, patch));
}
/** The environment sheet: which project's, what it starts with when that is not what is saved, and whether the Agent proposed it. */
export const envSheet = signal<{ id: string; at: number; env?: ProjectEnv; fromAgent?: boolean } | null>(null);
let opened = 0;
export function openEnvSheet(id: string, env?: ProjectEnv, fromAgent = false) { envSheet.value = { id, at: ++opened, ...(env ? { env } : {}), ...(fromAgent ? { fromAgent } : {}) }; }
/** Keep what the person saved. The first time, the apps this kind of work leans on go into the project too, the ones that are installed. */
export function saveEnvironment(id: string, env: ProjectEnv): boolean {
  const target = ownProject(id), had = target ? find(target)?.env : undefined;
  if (!target) return false;
  let next = updateProject(projectsState.peek(), target, { env });
  if (!had) for (const a of ENV_APPS[env.kind]) if (appById.peek().get(a)?.enabled && !next.projects.find((p) => p.id === target)?.apps.includes(a)) next = toggleApp(next, target, a);
  if (projectsLocked.peek()) return commit(next); // says why
  commit(next);
  announce("Environment saved");
  return true;
}
/** Keep which board the project is laid out on, and put that board in it, in place of one that is gone. */
export function keepBoard(id: string, board: string): boolean {
  const target = ownProject(id), p = target ? find(target) : undefined;
  if (!target || !p) return false;
  let next = updateProject(projectsState.peek(), target, { board });
  if (p.board && p.board !== board) next = removeItems(next, target, new Set([itemKey({ appId: CANVAS_APP, id: p.board })]));
  return commit(addItems(next, target, [{ appId: CANVAS_APP, id: board, kind: "item", title: p.name, addedAt: Date.now() }]).state);
}
/** The two may ask each other, or not any more. */
export function pairUp(a: string, b: string, on: boolean): boolean {
  const x = ownProject(a), y = ownProject(b);
  return !!x && !!y && commit(pairProjects(projectsState.peek(), x, y, on));
}
/** The projects `p` may ask, and that may ask it. */
export const pairedWith = (p: Project): Project[] => projects.value.filter((x) => paired(p, x));
/** The sheet that lists them, for the project with this id. */
export const pairSheet = signal<string | null>(null);
export const skipEnvironment = (id: string) => { editProject(id, { envAsked: true }); };
export function toggleProjectApp(id: string, appId: string) {
  const target = ownProject(id);
  if (!target) return;
  const had = find(target)?.apps.includes(appId);
  if (commit(toggleApp(projectsState.peek(), target, appId))) announce(`${appName(appId)} ${had ? "taken out" : "added"}`);
}

/** An app made in Builder was added to Mini: every project that holds it in Builder (`row`) gets the app itself among its apps. Only adds. */
export function joinInstalled(row: string, appId: string): void {
  if (!labProjects.peek() || projectsLocked.peek()) return;
  const key = keyOf({ appId: BUILDER_APP, id: row });
  let next = projectsState.peek();
  for (const p of next.projects) if (!p.apps.includes(appId) && p.items.some((i) => itemKey(i) === key)) next = toggleApp(next, p.id, appId);
  commit(next);
}

/** Delete with no dialog and an Undo. Nothing in it is closed or deleted, and a team's project stays the team's. */
export function deleteProjectWithUndo(id: string) {
  const s = projectsState.peek();
  const at = s.projects.findIndex((p) => p.id === id);
  const was = s.projects[at];
  if (!was) return;
  const name = find(id)?.name ?? was.name;
  const inside = currentId.peek() === id, shares = inside && sharedKeys.peek().size > 0;
  if (!commit(deleteProject(s, id))) return;
  if (inside) setCurrent(null);
  const text = was.team ? (shares ? `Emptied ${name}. What you shared is still shared.` : `Emptied ${name}. Its things are still open.`) : `Deleted ${name}. Its things were not deleted.`;
  announce(`${text} Undo available`);
  toast(text, { icon: "trash", ttl: UNDO_MS, action: "Undo", undo: true, onAction: () => {
    const now = projectsState.peek();
    if (now.projects.some((p) => p.id === was.id)) return;
    commit({ ...now, projects: [...now.projects.slice(0, at), was, ...now.projects.slice(at)] });
    announce(`${name} is back`);
  } });
}

/** The page that lists everything in a project (pages/contents). The sidebar stays where it is. */
export const openContents = (id: string) => { if (labProjects.peek() && find(id)) openCore("contents", id); };

/** The team's own space for a project (Portal): the whole window goes there, as from the workspace menu. */
export function openTeamSpace(p: Project) {
  const act = activeContext.peek();
  if (p.team && act?.account) void switchContext(contextFor({ account: act.account, org: act.org, workspace: act.workspace, project: p.team }));
}

/**
 * Open a thing that is not listed now: a page by its address, anything else by asking its app for it, as pressing its row would.
 * When the app answers that it has no such thing any more, the person is told and can take it out.
 */
export const openKept = (id: string, i: ProjectItem, activate: (e: SbEntry) => Promise<unknown>): Promise<void> =>
  openItem(i, activate, { words: "Take it out", run: () => removeFromProject(id, new Set([itemKey(i)])) });
/** The same for a thing kept anywhere. `gone`: what the person can do when its app has it no more. */
export async function openItem(i: ProjectItem, activate: (e: SbEntry) => Promise<unknown>, gone: { words: string; run: () => void }): Promise<void> {
  if (!appById.peek().get(i.appId)?.enabled) { toast(`${appName(i.appId)} is not in this workspace now.`, { icon: "warn" }); return; }
  if (i.kind === "tab" && i.url) { openUrl(i.url, i.appId); return; }
  // The Editor opens a file by its path, whether or not it was open today.
  if (i.appId === MINI.editor) { openView({ appId: i.appId, params: { path: i.id } }); return; }
  const answer = await activate({ appId: i.appId, id: i.id, kind: i.kind, title: i.title } as SbEntry) as { opened?: unknown; shown?: unknown; found?: unknown } | null;
  if (answer && typeof answer === "object" && (answer.opened === false || answer.shown === false || answer.found === false)) {
    toast(`${appName(i.appId)} can't find this any more.`, { icon: "warn", action: gone.words, onAction: gone.run });
  }
}
