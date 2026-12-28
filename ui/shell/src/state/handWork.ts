// Handing your work over (docs/design/project-starters.md, "Hand over your work"): what somebody has in a workspace or project, what
// is told about it, and what a teammate finds that was handed to them. Pure. What is read and written is handWorkStore.ts, the
// dialog frame/HandWorkDialog.tsx, the receiver's card frame/HandedWorkCard.tsx.
//
// What was handed is one entry of the place's core room `starters`, `over-<them>~<who handed it>`. The Portal says who wrote an
// entry, so one whose id names somebody else is nobody's word. The rest is read as a teammate's: checked, cut, and drawn as text.
import type { CoreEntry } from "@mini/types/coreRoom";
import { oneLine as line } from "@mini/types/oneLine";
import { cleanLines } from "./cover";
import { tasksOf } from "./firstDay";
import { recordKey, type HeldRecord } from "./handRecordsLogic";
import type { DiscussionEntry } from "./itemDiscussionsLogic";
import type { OnBoard } from "./newHere";
import { topicsOf, type Topic } from "./whoToAsk";

export const WORDS_MAX = 2000;
/** The most of each kind one entry holds, also when somebody hands over twice. */
export const TASKS_MAX = 100, TALKS_MAX = 50, TOPICS_KEPT = 30, APPS_MAX = 60;
const TITLE_MAX = 160;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** A note keeps its lines, and no more than one empty one between them. */
export const cleanNote = (v: unknown): string => cleanLines(v, WORDS_MAX);
const ID = /^[A-Za-z0-9_.-]{1,128}$/;
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export interface Who { id: string; name: string }
export interface HandedTask { id: string; title: string }
export interface HandedTalk { app: string; key: string; view?: string; title: string }
/** Records of an app the team made: how many. Not everybody in the place may see that app, so what they are called is not kept. */
export interface HandedRecords { app: string; n: number }

// ------------------------------------------------------------------ what somebody has

export type Piece = { key: string; title: string; sub: string } & ({ kind: "task"; id: string } | { kind: "talk"; talk: DiscussionEntry } | { kind: "topic"; topic: Topic } | { kind: "record"; record: HeldRecord });

/** What is with somebody here: their open tasks, due first; the open discussions handed to them, newest first; what they are asked about; and records of the apps the team made. */
export function workOf(who: string, from: { board: OnBoard; talks: Iterable<DiscussionEntry>; topics: readonly Topic[]; records?: readonly HeldRecord[] }, due: (key: string) => string): Piece[] {
  const tasks = tasksOf(from.board, who).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title));
  const talks = [...from.talks].filter((e) => e.with?.to.id === who && !e.resolved).sort((a, b) => b.lastAt - a.lastAt);
  return [
    ...tasks.map((t): Piece => ({ kind: "task", key: `task:${t.id}`, id: t.id, title: t.title, sub: t.due ? `Due ${due(t.due)}` : "No due date" })),
    ...talks.map((e): Piece => ({ kind: "talk", key: `talk:${e.id}`, talk: e, title: e.title, sub: e.with?.by.id === who ? "A discussion" : `A discussion, from ${e.with?.by.name}` })),
    ...topicsOf(from.topics, who).map((t): Piece => ({ kind: "topic", key: `topic:${t.id}`, topic: t, title: t.topic, sub: t.note ?? "In the list of who to ask" })),
    ...(from.records ?? []).map((r): Piece => ({ kind: "record", key: recordKey(r), record: r, title: r.title, sub: cap(r.of.kind.one) })),
  ];
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const GROUPS = { task: "Open tasks", talk: "Discussions waiting for an answer", topic: "What people ask about" } as const;
export interface Group { key: string; title: string; list: Piece[]; /** The app that these are records of. */ app?: HeldRecord["of"] }
/** The pieces under their headings: each kind, and the records of each app under its name. */
export function groupsOf(all: readonly Piece[]): Group[] {
  const out = new Map<string, Group>();
  for (const p of all) {
    const app = p.kind === "record" ? p.record.of : undefined, key = app ? `app:${app.kind.app}` : p.kind, g = out.get(key);
    if (g) g.list.push(p); else out.set(key, { key, title: app ? app.kind.appName : GROUPS[p.kind as keyof typeof GROUPS], list: [p], ...(app ? { app } : {}) });
  }
  return [...out.values()];
}

/** Who has open work here and is not in the place any more, the one with the most first. */
export function goneWith(from: { board: OnBoard; topics: readonly Topic[] }, known: ReadonlySet<string>): { id: string; n: number }[] {
  const n = new Map<string, number>(), add = (id: string) => { if (!known.has(id)) n.set(id, (n.get(id) ?? 0) + 1); };
  for (const t of from.board.tasks) if (t.column !== from.board.done && t.assignee?.startsWith("user:")) add(t.assignee.slice(5));
  for (const t of from.topics) add(t.who.id);
  return [...n].filter(([id]) => isId(id)).map(([id, k]) => ({ id, n: k })).sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1));
}

/** "Cal left, and 3 things in Atlas are still theirs". */
export function leftTitle(who: readonly { name: string; n: number }[], place: string): string {
  const n = who.reduce((a, g) => a + g.n, 0), l = who.length === 1 ? who[0].name || "Someone" : `${who.length} people`;
  return `${l} left, and ${n === 1 ? "1 thing" : `${n} things`} in ${place} ${n === 1 ? "is" : "are"} still theirs`;
}

const some = (n: number, one: string, many: string): string[] => (n ? [`${n} ${n === 1 ? one : many}`] : []);
export interface Count { tasks: number; talks: number; topics: number; records?: number }
export const countOf = (l: readonly Pick<Piece, "kind">[]): Count => ({ tasks: l.filter((p) => p.kind === "task").length, talks: l.filter((p) => p.kind === "talk").length, topics: l.filter((p) => p.kind === "topic").length, records: l.filter((p) => p.kind === "record").length });
/** "5 tasks, 2 discussions and 1 topic". Empty for nothing. */
export function countWords(c: Count): string {
  const l = [...some(c.tasks, "task", "tasks"), ...some(c.talks, "discussion", "discussions"), ...some(c.topics, "topic", "topics"), ...some(c.records ?? 0, "record", "records")];
  return l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`;
}

// ------------------------------------------------------------------ what was handed

/** Something handed to a teammate, and their name for it. `of`: whose work it was, when that is not the one who handed it. */
export interface Over { id: string; seq: number; to: string; by: Who; of?: string; at: number; words: string; tasks: HandedTask[]; talks: HandedTalk[]; topics: HandedTask[]; records: HandedRecords[]; value: unknown }
export type NewOver = Pick<Over, "words" | "tasks" | "talks" | "topics"> & { of?: string; records?: readonly HandedRecords[] };
export const overId = (to: string, by: string): string => `over-${to}~${by}`;

const things = (v: unknown, max: number): HandedTask[] => once((Array.isArray(v) ? v : []).filter(isObj).flatMap((t) => { const title = line(t.title, TITLE_MAX); return isId(t.id) && title ? [{ id: t.id, title }] : []; }), (t) => t.id).slice(0, max);
const talksIn = (v: unknown): HandedTalk[] => once((Array.isArray(v) ? v : []).filter(isObj).flatMap((t): HandedTalk[] => {
  const title = line(t.title, TITLE_MAX);
  return isId(t.app) && typeof t.key === "string" && t.key && t.key.length <= 400 && title ? [{ app: t.app, key: t.key, title, ...(isId(t.view) ? { view: t.view } : {}) }] : [];
}), (t) => `${t.app}\n${t.key}`).slice(0, TALKS_MAX);
/** How many of each app, together. */
function recordsIn(v: unknown): HandedRecords[] {
  const n = new Map<string, number>();
  for (const r of (Array.isArray(v) ? v : []).filter(isObj)) if (isId(r.app) && typeof r.n === "number" && Number.isInteger(r.n) && r.n > 0) n.set(r.app, Math.min(9999, (n.get(r.app) ?? 0) + r.n));
  return [...n].slice(0, APPS_MAX).map(([app, k]) => ({ app, n: k }));
}
/** The first of each. */
function once<T>(l: readonly T[], key: (t: T) => string): T[] { const seen = new Set<string>(); return l.filter((t) => { const k = key(t); return !seen.has(k) && !!seen.add(k); }); }

export function parseOver(e: CoreEntry): Over | null {
  const m = /^over-([^~]+)~([^~]+)$/.exec(e.id), v = e.value;
  if (!m || m[2] !== e.by || !isObj(v) || v.v !== 1) return null;
  const of = line(v.of, 60), got = { words: cleanNote(v.words), tasks: things(v.tasks, TASKS_MAX), talks: talksIn(v.talks), topics: things(v.topics, TOPICS_KEPT), records: recordsIn(v.records) };
  if (!got.words && !got.tasks.length && !got.talks.length && !got.topics.length && !got.records.length) return null;
  return { id: e.id, seq: e.seq, to: m[1], by: { id: e.by, name: line(v.byName, 60) || "A teammate" }, ...(of ? { of } : {}), at: e.at, ...got, value: v };
}
/** What to write. What the teammate was handed before, and has not said "Got it" to, stays in it. */
export function overValue(now: NewOver, byName: string, was: Over | null): Record<string, unknown> {
  // Two people's work in one entry is not one person's.
  const of = was && was.of !== now.of ? undefined : now.of, records = recordsIn([...(now.records ?? []), ...(was?.records ?? [])]);
  return {
    v: 1, byName, ...(of ? { of } : {}), words: cleanNote([was?.words, now.words].filter(Boolean).join("\n\n")),
    tasks: things([...now.tasks, ...(was?.tasks ?? [])], TASKS_MAX), talks: talksIn([...now.talks, ...(was?.talks ?? [])]), topics: things([...now.topics, ...(was?.topics ?? [])], TOPICS_KEPT), ...(records.length ? { records } : {}),
  };
}
export const overTo = (entries: readonly CoreEntry[], me: string): Over[] => entries.flatMap((e) => parseOver(e) ?? []).filter((o) => o.to === me && o.by.id !== me).sort((a, b) => b.at - a.at);

/** "Asha handed work over to you", "Asha gave you what Ben was doing". */
export const overTitle = (o: Pick<Over, "by" | "of" | "tasks" | "talks" | "topics">): string =>
  o.of ? `${o.by.name} gave you what ${o.of} was doing` : `${o.by.name} handed work over to you`;

export type Row = { key: string; title: string; sub: string } & ({ kind: "task"; id: string } | { kind: "talk"; talk: HandedTalk } | { kind: "topic"; id: string } | { kind: "record"; app: string });
/** `appName`: what an app is called for this person, where they have it. */
export const rowsOf = (o: Over, appName: (id: string) => string | undefined = () => undefined): Row[] => [
  ...o.tasks.map((t): Row => ({ kind: "task", key: `task:${t.id}`, id: t.id, title: t.title, sub: "Task" })),
  ...o.talks.map((t): Row => ({ kind: "talk", key: `talk:${t.app}:${t.key}`, talk: t, title: t.title, sub: "Discussion" })),
  ...o.topics.map((t): Row => ({ kind: "topic", key: `topic:${t.id}`, id: t.id, title: t.title, sub: "People ask you about it now" })),
  ...o.records.map((r): Row => ({ kind: "record", key: `record:${r.app}`, app: r.app, title: `${r.n === 1 ? "1 record" : `${r.n} records`} in ${appName(r.app) ?? "an app your team made"}`, sub: r.n === 1 ? "It names you now" : "They name you now" })),
];
/** What was handed, counted. */
export const overCount = (o: Pick<Over, "tasks" | "talks" | "topics" | "records">): Count => ({ tasks: o.tasks.length, talks: o.talks.length, topics: o.topics.length, records: o.records.reduce((n, r) => n + r.n, 0) });

// ------------------------------------------------------------------ what came of it

/** Why something stayed, once for each reason: "“Fix login” has changed hands since." */
export interface Stayed { title: string; why: "moved" | "gone" | "refused" | "lost" }
const WHY: Record<Stayed["why"], [string, string]> = {
  moved: ["was changed by somebody else a moment ago", "were changed by somebody else a moment ago"],
  gone: ["is gone", "are gone"],
  refused: ["could not be given to them", "could not be given to them"],
  lost: ["did not get through", "did not get through"],
};
export function stayedWords(l: readonly Stayed[]): string {
  return (Object.keys(WHY) as Stayed["why"][]).flatMap((why) => {
    const t = l.filter((s) => s.why === why).map((s) => `“${s.title}”`);
    return t.length ? [`${t.length < 3 ? t.join(" and ") : `${t[0]}, ${t[1]} and ${t.length - 2} more`} ${WHY[why][t.length === 1 ? 0 : 1]}.`] : [];
  }).join(" ");
}
