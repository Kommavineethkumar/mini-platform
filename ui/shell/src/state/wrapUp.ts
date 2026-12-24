// Wrapping up a project that is finished (docs/design/project-starters.md, "Wrap up a project"): what the Portal says of it, what is
// still open, where that can go on, and the words. Pure. Everything read was written by a teammate, so it is checked, cut, and drawn
// as text. wrapUpStore.ts reads for Home, wrapUpDo.ts does it, frame/WrapUpDialog.tsx and frame/FinishedCard.tsx show it.
import { capabilitiesFor, effectiveRole, type CollabScope, type ContextsTree } from "@mini/types";
import { bare } from "./inboxLogic";
import { parseBoard } from "./newHere";

export const WORDS_MAX = 2000;
/** Mini says that a project looks finished only when there was something to finish. */
const READY_TASKS = 3;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const text = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "").replace(/\n{3,}/g, "\n\n").trim()].slice(0, max).join("").trim() : "");
const whole = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
export const cleanWords = (v: string): string => text(v, WORDS_MAX);

// ------------------------------------------------------------------ what the Portal says of it

export interface Said { title: string; body: string; by: string; at: number }
export interface Facts { status: string; closed: boolean; done: number; open: number; marks: { open: number; closed: number }; since: number; /** The latest project update. */ said: Said | null }
export const isClosed = (status: unknown): boolean => status === "completed" || status === "archived";
/** The Portal's summary of a project. Null when it is not one. */
export function factsOf(raw: unknown): Facts | null {
  const s = isObj(raw) && isObj(raw.summary) ? raw.summary : null, p = s && isObj(s.project) ? s.project : null;
  if (!s || !p || typeof p.status !== "string") return null;
  const t = isObj(s.tasks) ? s.tasks : {}, m = isObj(s.milestones) ? s.milestones : {}, u = isObj(s.latestUpdate) ? s.latestUpdate : null;
  const title = line(u?.title, 160), body = text(u?.body, WORDS_MAX), by = isObj(u?.author) ? line(u.author.name, 60) : "";
  return {
    status: p.status, closed: isClosed(p.status), done: whole(t.done), open: whole(t.open), marks: { open: whole(m.open), closed: whole(m.closed) }, since: whole(p.createdAt),
    said: u && (title || body) ? { title, body, by: by || "A teammate", at: whole(u.createdAt) } : null,
  };
}
/** Everything in it is done, and nobody has said so. */
export const looksDone = (f: Facts): boolean => !f.closed && f.open === 0 && f.marks.open === 0 && f.done >= READY_TASKS;

const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`;
/** "12 tasks finished, 3 still open. 1 milestone is still open." */
export function countWords(f: Pick<Facts, "done" | "open" | "marks">): string {
  const tasks = f.done && f.open ? `${n(f.done, "task", "tasks")} finished, ${f.open} still open.` : f.done ? `${f.done === 1 ? "The one task is" : `All ${f.done} tasks are`} finished.` : f.open ? `${n(f.open, "task is", "tasks are")} open, none finished.` : "There are no tasks in it.";
  return f.marks.open ? `${tasks} ${n(f.marks.open, "milestone is", "milestones are")} still open.` : tasks;
}
/** What the words start from: what is known, for the person to add to. Empty when nothing was finished. */
export function firstWords(f: Facts, now: number): string {
  const did = [...(f.done ? [`${n(f.done, "task", "tasks")} finished`] : []), ...(f.marks.closed ? [`${n(f.marks.closed, "milestone", "milestones")} reached`] : [])].join(" and ");
  if (!did) return "";
  const d = new Date(f.since), y = d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" as const };
  return f.since ? `${did} since ${d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...y })}.` : `${did}.`;
}

// ------------------------------------------------------------------ what is still open

export interface Loose { id: string; title: string; sub: string; due: string | null; /** An address, `user:…`. */ assignee: string | null; notes: string; labels: string[]; risk?: string }
/** The open tasks, due first. `names`: people by account id. */
export function looseOf(raw: unknown, names: ReadonlyMap<string, string>, day: (key: string) => string): Loose[] {
  const board = parseBoard(raw), all = isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks.filter(isObj) : [], by = new Map(all.map((t) => [t.id, t] as const));
  return board.tasks.filter((t) => t.column !== board.done).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title)).map((t) => {
    const v = by.get(t.id) ?? {}, has = typeof v.assignee === "string" ? v.assignee : null, label = line(v.assigneeLabel, 60);
    const who = (has?.startsWith("user:") ? names.get(has.slice(5)) : "") || label;
    return {
      id: t.id, title: t.title, due: t.due, assignee: has, notes: typeof v.notes === "string" ? v.notes : "", labels: Array.isArray(v.labels) ? v.labels.filter((l): l is string => typeof l === "string") : [],
      ...(typeof v.risk === "string" && v.risk !== "low" ? { risk: v.risk } : {}),
      sub: [who || (has ? "Someone who left" : "Nobody has this"), ...(t.due ? [`due ${day(t.due)}`] : [])].join(", "),
    };
  });
}

/** Somewhere else in the same workspace where open work can go on. `path`: the Portal's address of it. */
export interface Place { path: string; name: string; word: "workspace" | "project" }
/** `closed`: projects that are finished themselves, by their bare ids. */
export function placesFor(tree: ContextsTree | null, scope: CollabScope, closed: ReadonlySet<string>): Place[] {
  const org = tree?.accounts.find((a) => a.id === scope.account)?.orgs.find((o) => o.id === scope.orgId), ws = org?.workspaces.find((w) => w.id === scope.workspaceId);
  if (!ws) return [];
  const may = (kind: "workspace" | "project", project?: string) => capabilitiesFor(effectiveRole({ org: org?.role, workspace: ws.role, project }, kind), kind).canWrite;
  return [
    ...(may("workspace") ? [{ path: `workspaces/${encodeURIComponent(bare(ws.id))}`, name: ws.name, word: "workspace" as const }] : []),
    ...ws.projects.filter((p) => p.id !== scope.projectId && !closed.has(bare(p.id)) && may("project", p.role)).map((p) => ({ path: `projects/${encodeURIComponent(bare(p.id))}`, name: p.name, word: "project" as const })).sort((a, b) => a.name.localeCompare(b.name)),
  ];
}
/** Projects somebody has completed or archived, from the workspace's list of them. */
export const closedIn = (raw: unknown): Set<string> => new Set((isObj(raw) && Array.isArray(raw.projects) ? raw.projects : []).filter(isObj).flatMap((p) => (typeof p.id === "string" && isClosed(p.status) ? [bare(p.id)] : [])));

/** The Portal takes 10,000 characters: a note near that is left as it is. */
const NOTES_ROOM = 9_000;
const onTop = (first: string, notes: string): string => (notes.length > NOTES_ROOM ? notes : [first, notes].filter(Boolean).join("\n\n"));
/** The task as it goes on elsewhere. A bot is not given it: it would start on it at once. */
export const goesOn = (t: Loose, from: string, keepWho: boolean): Record<string, unknown> => ({
  title: t.title, notes: onTop(`From the project ${from}.`, t.notes), ...(t.due ? { due: t.due } : {}), ...(t.labels.length ? { labels: t.labels } : {}), ...(t.risk ? { risk: t.risk } : {}),
  ...(keepWho && t.assignee?.startsWith("user:") ? { assignee: t.assignee } : {}),
});
/** What the one that stays says from then on. */
export const wentTo = (t: Loose, to: Place): string => onTop(`This goes on in the ${to.word} ${to.name}.`, t.notes);

export interface Outcome { carried: number; to?: Place; stayed: readonly string[]; /** Carried, but nobody has them there. */ free: number; /** Why the words were not posted; empty when they were, or there were none. */ unsaid: string }
const titles = (l: readonly string[]): string => (l.length < 3 ? l.map((t) => `“${t}”`).join(" and ") : `“${l[0]}” and ${l.length - 1} more`);
/** What did not go as asked, in sentences. Empty when all of it did. */
export const missedWords = (o: Outcome): string => [
  ...(o.unsaid ? [`How it went is not posted: ${o.unsaid}`] : []),
  ...(o.stayed.length ? [`Still here: ${titles(o.stayed)}, because Mini could not move ${o.stayed.length === 1 ? "it" : "them"} or someone has just changed ${o.stayed.length === 1 ? "it" : "them"}.`] : []),
].join(" ");
export const doneWords = (place: string, o: Outcome, now: boolean): string => {
  const went = o.carried && o.to ? `${n(o.carried, "task goes", "tasks go")} on in ${o.to.name}` : "", free = o.free ? `, ${o.free} without a person` : "";
  return now ? [`${place} is completed`, ...(went ? [`${went}${free}`] : [])].join(". ") : went ? `${went}${free}` : `How ${place} went is posted`;
};
