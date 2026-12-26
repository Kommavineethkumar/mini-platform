// Asks the apps for what a phrase about when is after (byTime.ts), each through its own read-only action, in the workspace in
// front only. The rows are made by the search's own readers (crossSearch.ts, crossSources.ts), so what an app keeps private
// stays out here as it does there; this file only keeps those of the right time and words and remembers when each one was.
// Live sessions are found among the sidebar's rows, which the shell holds: no app is asked for them.
// An app that is not here is left out without a word; one that fails or is slow is named.
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import type { ByKind, ByTime, ByWhat } from "./byTime";
import { hitsFromBookmarks, hitsFromConversations, hitsFromFiles, hitsFromHistory, hitsFromNotes, hitsFromTasks, SEARCH_SOURCE_TIMEOUT_MS, type CrossHit } from "./crossSearch";
import { DOCUMENTS_LIST, EVENTS_LIST, NOTEBOOK_LIST, eventsOf, hitsFromDocuments, hitsFromEvents, hitsFromNotebook } from "./crossSources";
import { dayKey, sharedBoard } from "./dayGlance";
import { TASKS_LIST } from "./dayGlanceAsk";
import { sessionsWithin } from "./liveSessions";
import { addDays, startOfDay } from "./quickAdd";
import type { SbEntry } from "./sidebarModel";
import { hasWords } from "./words";

/** A found thing, with the moment it was found by. `day`: that is a day, with no time of its own. */
export interface TimedHit { hit: CrossHit; at: number; day?: true; what: ByWhat }
export interface ByTimeAnswer { workspace: string; found: TimedHit[]; /** Apps that did not answer, by name. */ failed: string[] }

type Row = Record<string, unknown>;
type One = Exclude<ByKind, "any" | "picture" | "session">;
const ACTION: Record<One, readonly string[]> = {
  note: ["notes.list.v1", "notes.search.v1"], file: ["files.search.v1"], pdf: [DOCUMENTS_LIST, "files.search.v1"], task: [TASKS_LIST], page: ["browser.history.search.v1"],
  bookmark: ["browser.bookmarks.list.v1"], chat: ["agent.conversations.search.v1"], notebook: [NOTEBOOK_LIST], event: [EVENTS_LIST],
};
/** What "what did I do yesterday" looks through. */
const EVERYTHING: readonly One[] = ["note", "file", "pdf", "task", "event", "chat", "bookmark", "notebook", "page"];
const PICTURE = /\.(?:png|jpe?g|gif|webp|heic|heif|avif|svg|bmp|tiff?)$/i, PDF = /\.pdf$/i;
/** Each action's own most. */
const NOTES_MAX = 500, NOTES_FOUND_MAX = 200, TASKS_MAX = 500, PAGES_MAX = 200, CHATS_MAX = 50, LIBRARY_MAX = 30, EVENTS_MAX = 100, EVENT_DAYS = 31, EVENT_ASKS = 3;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number.NaN);
const rowsOf = (out: unknown, key: string): Row[] => { const l = (out as Row | null | undefined)?.[key]; return Array.isArray(l) ? l.filter((x): x is Row => !!x && typeof x === "object") : []; };
const dayFrom = (key: unknown): number => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(key)); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Number.NaN; };

const takes = (a: ActionInfo, field: string): boolean => field in ((a.input as { properties?: object } | undefined)?.properties ?? {});
/** The read-only actions that can answer `b`, by id. A Files that cannot look by time has nothing to say here. */
export function byTimeSources(b: ByTime, actions: readonly ActionInfo[]): Map<string, ActionInfo> {
  const kinds = kindsOf(b), out = new Map<string, ActionInfo>();
  for (const id of kinds.flatMap((k) => ACTION[k])) {
    const a = actions.find((x) => x.id === id && x.sideEffect === "none");
    if (a && (id !== "files.search.v1" || takes(a, "since"))) out.set(id, a);
  }
  return out;
}
function kindsOf(b: ByTime): readonly One[] {
  if (b.kind === "picture") return ["file"];
  if (b.kind === "session") return [];
  if (b.kind !== "any") return [b.kind];
  return b.what === "changed" ? ["note", "file", "task", "notebook"] : EVERYTHING;
}

/** Can the sidebar's rows hold some of what `b` is after? */
export const byTimeRows = (b: ByTime): boolean => b.kind === "session" || (b.kind === "any" && b.what !== "changed");

/** `rows` are the sidebar's (state/sidebar.ts `searchRows`). Resolves once every app has answered or run out of time; never rejects. Newest first; what is due or ahead, soonest first; sessions as `sessionsWithin` has them. */
export async function askByTime(b: ByTime, actions: readonly ActionInfo[], invoke: (r: InvokeRequest) => Promise<InvokeResponse>, context: Context | undefined, now: number, rows: readonly SbEntry[] = []): Promise<ByTimeAnswer> {
  const workspace = context?.workspace ?? "", failed: string[] = [], sources = byTimeSources(b, actions), words = b.words;
  const from = b.span?.from ?? 0, to = b.span?.to ?? Number.POSITIVE_INFINITY, within = (t: number): boolean => t >= from && t < to;
  const ask = async <T>(id: string, input: Record<string, unknown>, read: (out: unknown, appId: string) => T): Promise<T | undefined> => {
    const a = sources.get(id);
    if (!a) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too slow")), SEARCH_SOURCE_TIMEOUT_MS); });
    try {
      const r = await Promise.race([invoke({ action: a.id, input, ...(context ? { context } : {}) }), late]);
      if (r.status !== "ok") throw new Error("no answer");
      return read(r.output, a.appId);
    } catch {
      const name = a.appName || a.appId;
      if (!failed.includes(name)) failed.push(name);
      return undefined;
    } finally { clearTimeout(timer); }
  };
  /** Rows of the right time, through the search's own reader; `at` is looked up again by what the reader calls the row. */
  const timed = (rows: Row[], when: (r: Row) => { at: number; what: ByWhat }, ref: (r: Row) => string, hits: (rows: Row[]) => CrossHit[]): TimedHit[] => {
    const at = new Map<string, { at: number; what: ByWhat }>(), kept: Row[] = [];
    for (const r of rows) { const w = when(r); if (within(w.at) && !at.has(ref(r))) { at.set(ref(r), w); kept.push(r); } }
    return hits(kept).flatMap((hit) => { const w = at.get(hit.ref ?? hit.url ?? ""); return w ? [{ hit, ...w }] : []; });
  };
  const byId = (r: Row): string => str(r.id);
  const files = (query: string, keep: (path: string) => boolean): Promise<TimedHit[] | undefined> => ask("files.search.v1", { query, since: from, until: to - 1 }, (out, appId) =>
    timed(rowsOf(out, "results").filter((f) => keep(str(f.path))), (f) => ({ at: num(f.mtime), what: "changed" }), (f) => str(f.path), (l) => hitsFromFiles({ results: l }, words, appId, l.length)));

  const read: Record<One, () => Promise<(TimedHit[] | undefined)[]>> = {
    note: async () => [await ask(words && sources.has("notes.search.v1") ? "notes.search.v1" : "notes.list.v1", words ? { query: words, limit: NOTES_FOUND_MAX } : { limit: NOTES_MAX }, (out, appId) =>
      // "Notes from last week" were written or changed then. The change says more, when both are in it.
      timed(rowsOf(out, "notes").filter((n) => !words || hasWords(words, [n.title, n.text])), (n) => {
        const made = { at: num(n.createdAt), what: "made" as const }, changed = { at: num(n.updatedAt), what: "changed" as const };
        return b.what === "made" ? made : b.what === "changed" || within(changed.at) ? (changed.at === made.at ? made : changed) : made;
      }, byId, (l) => hitsFromNotes({ notes: l }, words, appId, l.length)))],
    file: async () => [await files(words, b.kind === "picture" ? (p) => PICTURE.test(p) : b.kind === "any" ? (p) => !PDF.test(p) || !sources.has(DOCUMENTS_LIST) : () => true)],
    pdf: async () => Promise.all([
      b.what === "changed" ? undefined : ask(DOCUMENTS_LIST, { limit: LIBRARY_MAX }, (out, appId) => timed(rowsOf(out, "documents").filter((d) => hasWords(words, [d.title, d.path])), (d) => ({ at: num(d.updatedAt), what: "opened" }), (d) => str(d.path), (l) => hitsFromDocuments({ documents: l }, words, appId, now, l.length))),
      b.what === "opened" || b.kind === "any" ? undefined : files(".pdf", (p) => PDF.test(p) && hasWords(words, [p])),
    ]),
    task: async () => {
      const all = await ask(TASKS_LIST, { limit: TASKS_MAX }, (out, appId) => ({ out, appId }));
      if (!all) return [];
      // On a board others share, whose a task is has to be asked. On this device's own, every task is this person's.
      const own = (b.mine || b.kind === "any") && sharedBoard(all.out) ? await ask(TASKS_LIST, { assignee: "me", limit: TASKS_MAX }, (out) => new Set(rowsOf(out, "tasks").map(byId))) : undefined;
      if (!own && (b.mine || b.kind === "any") && sharedBoard(all.out)) return [];
      const rows = new Map(rowsOf(all.out, "tasks").map((t) => [byId(t), t]));
      return [hitsFromTasks(all.out, words, all.appId, TASKS_MAX).flatMap((hit): TimedHit[] => {
        const t = rows.get(hit.ref ?? "") ?? {}, columns = hit.facts?.columns ?? [], due = dayFrom(t.due), changed = num(t.updatedAt);
        const done = columns.length > 1 && hit.facts?.column === (hit.facts?.reviewed ?? columns[columns.length - 1]?.id);
        if ((own && !own.has(hit.ref ?? "")) || !hasWords(words, [t.title, t.notes]) || (b.open && done) || (b.what === "done" && !done)) return [];
        if (b.late && !(due < startOfDay(now))) return [];
        if (!b.span || b.what === "due") return Number.isFinite(due) ? (within(due) ? [{ hit, at: due, day: true, what: "due" }] : []) : b.span || b.late || b.what === "due" ? [] : [{ hit, at: Number.POSITIVE_INFINITY, what: "" }];
        // A board keeps no moment a task was finished: it is the last change to a finished one, as in its own report.
        return within(changed) ? [{ hit, at: changed, what: done ? "done" : "changed" }] : [];
      })];
    },
    // "Pages I visited" leaves out those the agent opened by itself; the history holds both.
    page: async () => [await ask("browser.history.search.v1", { q: words, since: from, until: to - 1, limit: PAGES_MAX }, (out, appId) =>
      timed(rowsOf(out, "entries").filter((p) => p.private !== true && (p.by !== "agent" || !b.what && b.kind === "page")), (p) => ({ at: num(p.visitedAt), what: "opened" }), (p) => str(p.url), (l) => hitsFromHistory({ entries: l }, words, appId, l.length)))],
    bookmark: async () => [await ask("browser.bookmarks.list.v1", { sinceMs: from }, (out, appId) =>
      timed(rowsOf(out, "bookmarks").filter((m) => hasWords(words, [m.title, m.url, m.folder]) && (b.kind !== "any" || m.private !== true)), (m) => ({ at: num(m.addedAt), what: "made" }), (m) => str(m.url), (l) => hitsFromBookmarks({ bookmarks: l }, words, appId, l.length)))],
    chat: async () => [await ask("agent.conversations.search.v1", { ...(words ? { q: words } : {}), since: new Date(from).toISOString(), until: new Date(to - 1).toISOString(), limit: CHATS_MAX, includeBots: false }, (out, appId) =>
      timed(rowsOf(out, "conversations"), (c) => ({ at: num(c.updatedAt), what: "opened" }), byId, (l) => hitsFromConversations({ conversations: l }, "", appId, l.length)))],
    notebook: async () => [await ask(NOTEBOOK_LIST, {}, (out, appId) =>
      timed(rowsOf(out, "pages").filter((p) => p.private !== true && hasWords(words, [p.title])), (p) => ({ at: num(p.updated), what: "changed" }), byId, (l) => hitsFromNotebook({ pages: l }, null, words, appId, l.length)))],
    event: async () => {
      // The Schedule answers for a month at a time: the pieces nearest to now, at most three of them.
      const last = addDays(Math.min(to, 8e15), -1), back = from < startOfDay(now), ranges: { from: number; to: number }[] = [];
      for (let i = 0; i < EVENT_ASKS; i++) {
        const a = back ? Math.max(from, addDays(last, -EVENT_DAYS * (i + 1) + 1)) : addDays(from, EVENT_DAYS * i), z = back ? addDays(last, -EVENT_DAYS * i) : Math.min(last, addDays(from, EVENT_DAYS * (i + 1) - 1));
        if (a <= z) ranges.push({ from: startOfDay(a), to: startOfDay(z) });
      }
      const appId = sources.get(EVENTS_LIST)?.appId ?? "";
      const events = (await Promise.all(ranges.map((r) => ask(EVENTS_LIST, { from: dayKey(r.from), to: dayKey(r.to), limit: EVENTS_MAX }, eventsOf)))).flatMap((e) => e ?? [])
        // What did I do: the ones that are over, and the person's own.
        .filter((e) => within(Date.parse(str(e.start))) && (b.kind !== "any" || (e.yours !== false && Date.parse(str(e.start)) <= now)));
      const start = new Map(events.map((e) => [`${str(e.id)} ${str(e.day) || str(e.start).slice(0, 10)}`, Date.parse(str(e.start))]));
      return [hitsFromEvents(events, words, appId, now, events.length).map((hit) => ({ hit, at: start.get(`${hit.ref} ${str(hit.params?.day)}`) ?? Number.NaN, what: "" as const }))];
    },
  };
  const parts = await Promise.all(kindsOf(b).filter((k) => ACTION[k].some((id) => sources.has(id))).map((k) => read[k]()));
  // What did I do: the sessions that have begun.
  const sessions = byTimeRows(b) ? sessionsWithin(rows, words, { from, to: b.kind === "any" ? Math.min(to, now + 1) : to }, now).map((s): TimedHit => ({ ...s, what: "" })) : [];
  const all = [...parts.flat().flatMap((p) => p ?? []), ...sessions], ahead = b.what === "due" || !b.span || (b.kind === "event" && to > now);
  // One PDF is in the Reader and in Files: the row that knows the page stays.
  const inReader = new Set(all.flatMap((t) => (t.hit.kind === "document" ? [t.hit.ref] : [])));
  const found = all.filter((t) => t.hit.kind !== "file" || !inReader.has(t.hit.ref)).sort((x, y) => (b.kind === "session" ? 0 : ahead ? x.at - y.at : y.at - x.at) || 0)
    .map((t) => (context ? { ...t, hit: { ...t.hit, workspace } } : t));
  return { workspace, found, failed };
}
