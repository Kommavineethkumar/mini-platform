// Which pages belong to the project the person is in (Labs: Projects), the live half: the notes in storage, what adds to them and what
// takes from them. The rules are in core/projectTrail.ts, the choice on each list in ui/ProjectOnly.tsx.
//
// The shell says which project the window is in and which tabs are its own (@mini/kit projectHere.ts), and only while the lab is on, so
// with it off nothing here is written or shown. Each project has a key of its own (`browser.projectTrail.<id>`): a write stays small,
// and it is made for a few pages at a time, not for each. The shell does not say when a project is deleted: its note is then the longest
// unused one, and goes when there are too many.
//
// Only the Browser's own pages read this. No action hands it out, to an agent or another app (projectTrail.agents.test.ts).
import { signal } from "@preact/signals";
import { onProjectHere, projectHere, type ProjectHere } from "@mini/kit";
import { HISTORY_CLEARED_COMMAND, readHistoryCleared } from "./core/lookAgainHistoryTie";
import { TRAIL_PROJECTS_MAX, addRows, cutPages, cutSince, emptyTrail, newestVisits, readTrail, storeTrail, tabInProject, tie, trailKey, type Cut, type Taken, type Trail, type TrailRow } from "./core/projectTrail";
import { TAB_WRITE_ATTEMPTS } from "./core/tabStore";
import { HISTORY_CAP, KV, type HistoryEntry, type Tab } from "./core/types";
import { mini } from "./mini";

/** The note of the project the person is in, with what still waits to be written; null while there is none. */
export const trailHere = signal<{ id: string; trail: Trail } | null>(null);
/** Whether the lists show only the project: the person's last choice, on this device. */
export const projectOnly = signal(false);

/** Pages wait this long for others, so a run of them is one write. */
export const TRAIL_SAVE_MS = 2000;
/** The lists are looked at again for deleted pages at most this often. */
export const TRAIL_TIE_MS = 20_000;

const trailStoreKey = (id: string) => KV.projectTrailPrefix + id;
const workspaceNow = () => mini.context?.workspace;
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

// ---------------------------------------------------------------- the store

/** Change one stored note on top of what is stored now: another Browser view may have added to it. False when it is not one this Mini can read. */
async function change(id: string, ws: string | undefined, fn: (t: Trail) => Trail): Promise<boolean> {
  const key = trailStoreKey(id);
  for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
    if (workspaceNow() !== ws) throw new Error("The workspace changed.");
    const raw = await mini.kv.get<unknown>(key, ws);
    const cur = readTrail(raw);
    if (!cur) return false;
    const next = fn(cur);
    if (next === cur) return true;
    const value = storeTrail(next);
    const swapped = await mini.kv.compareExchange?.(key, raw ?? undefined, value, ws);
    if (swapped === false) continue;
    if (swapped === undefined) await (value ? mini.kv.set(key, value, ws) : mini.kv.delete(key, ws));
    if (value && raw == null) await dropOldest(ws, id);
    return true;
  }
  throw new Error("The project's pages kept changing while saving.");
}

const storedIds = async (ws: string | undefined): Promise<string[]> =>
  (await mini.kv.list?.(KV.projectTrailPrefix, ws) ?? []).filter((k) => k.startsWith(KV.projectTrailPrefix)).map((k) => k.slice(KV.projectTrailPrefix.length));

/** A project was added: the ones unused the longest make room. One this Mini cannot read counts, and stays. */
async function dropOldest(ws: string | undefined, justAdded: string): Promise<void> {
  const ids = await storedIds(ws);
  if (ids.length <= TRAIL_PROJECTS_MAX) return;
  const old = await Promise.all(ids.filter((id) => id !== justAdded).map(async (id) => ({ id, used: readTrail(await mini.kv.get<unknown>(trailStoreKey(id), ws))?.used })));
  const go = old.flatMap((o) => (o.used === undefined ? [] : [{ id: o.id, used: o.used }])).sort((a, b) => a.used - b.used).slice(0, ids.length - TRAIL_PROJECTS_MAX);
  for (const { id } of go) await mini.kv.delete(trailStoreKey(id), ws);
}

// ---------------------------------------------------------------- adding

const waiting = new Map<string, Map<string, TrailRow>>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Tabs found to be opened from the project's own, for as long as this view lives; and when the person came into the project. */
const opened = new Map<string, Set<string>>();
let since = Number.POSITIVE_INFINITY;

const hereId = (): string | undefined => projectHere()?.key;

function add(id: string, key: string, row: TrailRow): void {
  let rows = waiting.get(id);
  if (!rows) { rows = new Map(); waiting.set(id, rows); }
  const one = new Map([[key, row]]);
  rows.set(key, addRows({ used: 0, rows }, one).rows.get(key) ?? row);
  const cur = trailHere.peek();
  if (cur?.id === id) trailHere.value = { id, trail: addRows(cur.trail, one) };
  if (!saveTimer) saveTimer = setTimeout(() => { void flushTrail(); }, TRAIL_SAVE_MS);
}

/** Write what waits. Pages that could not be written are let go: a note is a help, never worth an error. */
export function flushTrail(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const ws = workspaceNow();
  return serial(async () => {
    // Taken now, not before: what is deleted while a write waits its turn is out of `waiting` by then, and a deletion made during the
    // write is next in line.
    for (const [id, rows] of [...waiting]) {
      waiting.delete(id);
      try { if (workspaceNow() === ws) await change(id, ws, (t) => addRows(t, rows)); } catch { /* see above */ }
    }
  });
}

type NotedTab = Pick<Tab, "id" | "parentId" | "openedAt" | "private" | "agent" | "peek">;
function note(tab: NotedTab | null | undefined, tabs: readonly Tab[], url: string, row: TrailRow): void {
  const p = projectHere(), id = p?.key;
  if (!p || !id || !tab || tab.private || tab.agent || tab.peek) return;
  let mine = opened.get(id);
  if (!mine) { mine = new Set(); opened.set(id, mine); }
  if (!tabInProject(tab, tabs, { ids: p.ids, opened: mine, since })) return;
  if (!p.ids.has(tab.id)) mine.add(tab.id);
  const key = trailKey(url);
  if (key) add(id, key, row);
}
/** A page was visited in `tab`, at the very time History has for it. */
export const noteTrailVisit = (tab: NotedTab, tabs: readonly Tab[], url: string, at: number): void => note(tab, tabs, url, { at });
/** A page was bookmarked, put in Read later or downloaded in `tab`. */
export const noteTrailSaved = (tab: NotedTab | null | undefined, tabs: readonly Tab[], url: string): void => note(tab, tabs, url, { at: Date.now(), saved: true });

// ---------------------------------------------------------------- forgetting

/** What was taken out of each project's note, so Undo of a deletion can put it back. */
export type TrailTaken = Map<string, Taken>;

/** Take pages out of every project's note, the ones that wait first. */
async function cutAll(fn: (t: Trail) => Cut): Promise<TrailTaken> {
  const ws = workspaceNow(), out: TrailTaken = new Map();
  const took = (id: string, taken: Taken) => { if (taken.size) out.set(id, new Map(addRows({ used: 0, rows: out.get(id) ?? new Map() }, taken).rows)); };
  for (const [id, rows] of [...waiting]) {
    const { trail, taken } = fn({ used: 0, rows });
    took(id, taken);
    if (trail.rows.size) waiting.set(id, new Map(trail.rows)); else waiting.delete(id);
  }
  const cur = trailHere.peek();
  if (cur) { const { trail } = fn(cur.trail); if (trail !== cur.trail) trailHere.value = { id: cur.id, trail }; }
  await serial(async () => {
    for (const id of await storedIds(ws)) {
      let taken: Taken = new Map();
      await change(id, ws, (t) => { const c = fn(t); taken = c.taken; return c.trail; });
      took(id, taken);
    }
  });
  return out;
}

/** All of History was deleted: so is every note. */
export async function forgetTrails(): Promise<void> {
  const ws = workspaceNow();
  waiting.clear();
  const cur = trailHere.peek();
  if (cur) trailHere.value = { id: cur.id, trail: emptyTrail() };
  await serial(async () => { for (const id of await storedIds(ws)) await mini.kv.delete(trailStoreKey(id), ws); });
}
/** History was deleted from `from` on. */
export const forgetTrailSince = (from: number): Promise<TrailTaken> => cutAll((t) => cutSince(t, from));
/** The visits in `gone` were deleted, and `left` are the lists as they are now. */
export async function forgetTrailVisits(gone: readonly HistoryEntry[], ...left: readonly (readonly HistoryEntry[])[]): Promise<void> {
  const keys = new Set(gone.flatMap((h) => trailKey(h.url) ?? []));
  if (keys.size) { const newest = newestVisits(...left.map((l) => l.filter((h) => h.by !== "agent"))); await cutAll((t) => cutPages(t, keys, newest)); }
}
/** Undo of `forgetTrailSince`. */
export async function restoreTrail(taken: TrailTaken): Promise<void> {
  const ws = workspaceNow();
  await serial(async () => { for (const [id, rows] of taken) await change(id, ws, (t) => addRows(t, rows)); });
  const cur = trailHere.peek(), mine = cur && taken.get(cur.id);
  if (cur && mine && workspaceNow() === ws) trailHere.value = { id: cur.id, trail: addRows(cur.trail, mine) };
}

let tiedAt = Number.NEGATIVE_INFINITY;
let tiedId: string | undefined;
/** Let go of pages that are in none of the lists any more (deleted in Settings, aged out), in the note of the project the person is in. */
export async function tieTrail(now = Date.now()): Promise<void> {
  const id = hereId(), ws = workspaceNow();
  if (!id || (id === tiedId && now - tiedAt < TRAIL_TIE_MS)) return;
  tiedAt = now; tiedId = id;
  try {
    const [visits, marks, later, files] = await Promise.all([KV.history, KV.bookmarks, KV.readLater, KV.downloads].map((k) => mini.kv.get<unknown>(k, ws)));
    if (visits != null && !Array.isArray(visits)) return;
    const list = ((visits ?? []) as HistoryEntry[]).filter((h) => typeof h?.url === "string" && typeof h.visitedAt === "number" && h.by !== "agent");
    const saved = savedKeys((marks as { items?: unknown } | null | undefined)?.items, (later as { items?: unknown } | null | undefined)?.items, files);
    const book = { visits: newestVisits(list), full: list.length >= HISTORY_CAP, oldest: list.reduce((a, h) => Math.min(a, h.visitedAt), Number.POSITIVE_INFINITY), saved };
    const fn = (t: Trail) => tie(t, book, now);
    await serial(() => change(id, ws, fn));
    const cur = trailHere.peek();
    if (cur?.id === id && workspaceNow() === ws) { const trail = fn(cur.trail); if (trail !== cur.trail) trailHere.value = { id, trail }; }
  } catch { /* looked at again the next time a list opens */ }
}
function savedKeys(...lists: unknown[]): Set<string> | null {
  const out = new Set<string>();
  for (const list of lists) {
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list)) return null;
    for (const x of list as ({ url?: unknown } | null)[]) { const key = typeof x?.url === "string" ? trailKey(x.url) : null; if (key) out.add(key); }
  }
  return out;
}

// ---------------------------------------------------------------- the project in front

async function load(id: string, current: () => boolean): Promise<boolean> {
  const ws = workspaceNow();
  const trail = await serial(async () => current() ? readTrail(await mini.kv.get<unknown>(trailStoreKey(id), ws)) : undefined).catch(() => undefined);
  if (!current() || hereId() !== id || workspaceNow() !== ws) return false;
  trailHere.value = { id, trail: addRows(trail ?? emptyTrail(), waiting.get(id) ?? new Map()) };
  return true;
}

let choiceRead = false, choiceVisit = 0;
async function loadChoice(): Promise<void> {
  if (choiceRead) return;
  choiceRead = true;
  const ws = workspaceNow(), visit = ++choiceVisit;
  const on = await mini.kv.get<unknown>(KV.projectOnly, ws).then((v) => v === true, () => false);
  // A choice made while this was read is the newer one.
  if (choiceRead && visit === choiceVisit && workspaceNow() === ws && !chosen) projectOnly.value = on;
}
let chosen = false;
/** The person picked what the lists show. Kept for the next list, the next project and the next start. */
export function setProjectOnly(on: boolean): void {
  chosen = true;
  projectOnly.value = on;
  const ws = workspaceNow();
  void serial(() => mini.kv.set(KV.projectOnly, on, ws)).catch(() => { /* holds until the Browser closes */ });
}

/** Follow the project the shell names, and changes other Browser views make. Nothing is read before the shell names one. */
export function startProjectTrail(): () => void {
  let id: string | undefined, visit = 0, live = true;
  const ownVisit = (at = visit) => () => live && visit === at;
  const enter = (p: ProjectHere | null) => {
    if (p) void loadChoice();
    if (p?.key === id) return;
    if (waiting.size) void flushTrail();
    id = p?.key;
    visit++;
    since = Date.now();
    trailHere.value = null;
    if (id) {
      const current = ownVisit();
      void load(id, current).then((accepted) => { if (accepted && current()) return tieTrail(); });
    }
  };
  const hidden = () => { if (document.visibilityState === "hidden" && waiting.size) void flushTrail(); };
  const leaving = () => { if (waiting.size) void flushTrail(); };
  const stops = [
    onProjectHere(enter),
    mini.on?.("context", () => {
      // Another workspace has other projects, and its own notes and choice.
      visit++;
      waiting.clear(); opened.clear(); trailHere.value = null; projectOnly.value = false; ++choiceVisit; choiceRead = chosen = false; id = undefined; tiedId = undefined;
      enter(projectHere());
    }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (!id || e.appId !== mini.app?.id || e.workspace !== workspaceNow()) return;
      if (e.key === trailStoreKey(id)) void load(id, ownVisit());
    }),
    // Settings deleted browsing data; the shell sends its word while Look again is on, and `tieTrail` sees to it otherwise.
    mini.on?.("command", (c: { name?: string; args?: unknown } | null) => {
      const word = c?.name === HISTORY_CLEARED_COMMAND ? readHistoryCleared(c.args) : null;
      if (word) void (word.since === undefined ? forgetTrails() : forgetTrailSince(word.since)).catch(() => {});
    }),
  ];
  document.addEventListener("visibilitychange", hidden);
  window.addEventListener("pagehide", leaving);
  return () => {
    live = false;
    for (const stop of stops) stop?.();
    document.removeEventListener("visibilitychange", hidden);
    window.removeEventListener("pagehide", leaving);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null; waiting.clear(); opened.clear(); trailHere.value = null; projectOnly.value = false; ++choiceVisit; choiceRead = chosen = false; tiedId = undefined; since = Number.POSITIVE_INFINITY;
  };
}
