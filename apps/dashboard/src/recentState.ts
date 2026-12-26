// What "Recent activity" reads: the host's log, then the read-only lists of the apps that are here, for the names (core/recent.ts puts
// them together). Each on its own: an app that is missing, slow to answer or refused takes nothing from the others, and the log alone
// still says what was done. A team's board, and what teammates wrote there, is not what this person did, so in a team workspace the
// board only gives names.
import type { ActivityRow } from "./client";
import { AGENT_APP, BRIEFING_SOURCES, FOCUS_APP, TEAMBOARD_APP } from "./core/briefing";
import { TASKS_MAX, readEvent, readNote } from "./core/livePins";
import { NOTES_APP, SCHEDULE_APP, type LiveRef } from "./core/pins";
import { askThings, focusThings, namesWanted, noteThings, pdfThings, recentRows, refKey, taskThings, type Recent, type Thing } from "./core/recent";
import type { Store } from "./store";

/** How much of the log is read: one answer serves this tile and the counts at the top. */
export const LOG_ROWS = 200;
/** How many things are asked for by id: those a hand-off names that no list has. */
const ASKED = 6;
/** An app that takes longer than this is left out until the next read. */
const SLOW_MS = 4_000;

export async function readRecent(store: Store, log: ActivityRow[]): Promise<Recent> {
  const soon = <T,>(p: Promise<T>): Promise<T | null> => Promise.race([p.catch(() => null), new Promise<null>((done) => { setTimeout(done, SLOW_MS, null); })]);
  const widget = (app: string, id: string): Promise<unknown> => { const d = store.decls.peek().find((w) => w.appId === app && w.id === id); return d ? soon(store.readApp(d, undefined)) : Promise.resolve(null); };
  const here = (app: string) => store.decls.peek().some((w) => w.appId === app);
  const [board, notes, focus, pdfs, runs] = await Promise.all([
    here(TEAMBOARD_APP) ? soon(store.sharedRead("teamboard.tasks.list.v1", { limit: TASKS_MAX })) : null,
    widget(NOTES_APP, "recent"),
    here(FOCUS_APP) && store.decls.peek().some((w) => w.appId === FOCUS_APP && w.id === BRIEFING_SOURCES.focus.widget) ? soon(store.sharedRead("focus.digest.list.v1", { sinceDays: 7, limit: 50 })) : null,
    widget("dev.mini.reader", "continue"),
    here(AGENT_APP) ? soon(store.cachedAgentRuns(20)) : null,
  ]);
  const tasks = taskThings(board), names = new Map<string, string>(listed(board).map((t) => [refKey({ k: "task", id: t.id }), t.title]));
  const things: Thing[] = [...(store.orgWorkspace() ? [] : tasks), ...noteThings(notes), ...focusThings(focus), ...pdfThings(pdfs), ...askThings(runs)];
  for (const t of things) names.set(t.key, t.title);
  await Promise.all(namesWanted(log, new Set(names.keys()), ASKED).map(async (ref) => { const t = await soon(titleOf(store, ref)); if (t) names.set(refKey(ref), t); }));
  return { rows: recentRows(log, things, names, Date.now()), log };
}

const listed = (board: unknown): { id: string; title: string }[] => {
  const tasks = (board as { tasks?: unknown } | null)?.tasks;
  return Array.isArray(tasks) ? tasks.filter((t): t is { id: string; title: string } => typeof t?.id === "string" && typeof t?.title === "string" && t.title.trim() !== "") : [];
};

async function titleOf(store: Store, ref: LiveRef): Promise<string | undefined> {
  if (ref.k === "note" && store.decls.peek().some((d) => d.appId === NOTES_APP)) { const n = readNote(await store.sharedRead("notes.get.v1", { id: ref.id })); return n.s === "ok" && n.k === "note" ? n.title : undefined; }
  if (ref.k === "event" && store.decls.peek().some((d) => d.appId === SCHEDULE_APP)) { const e = readEvent(await store.sharedRead("schedule.event.when.v1", { id: ref.id, day: ref.day })); return e.s === "ok" && e.k === "event" ? e.title : undefined; }
  return undefined;
}
