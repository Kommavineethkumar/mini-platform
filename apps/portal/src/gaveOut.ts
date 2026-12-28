// "Work you gave out" on Home: the tasks this person handed to other people, where each one stands, and asking how one is
// going. Pure: the section (sections/GaveOut.tsx) reads, draws and sends. What a hand-over, "I have this" and "Finished" look
// like in a comment, how it is going and when that is worth asking is `@mini/briefs/handover`'s word, the same one Board uses.
import { askerIn, finishedNote, handoverState, lookedOver, progressNote, type HandoverComment } from "@mini/briefs/handover";
import { lookAt } from "@mini/briefs/look-over";
import { addressParts } from "@mini/types";
import { isReviewColumn } from "./projectHome";
import { isOverdue } from "./projects";
import type { MeWorkspace, OrgTask } from "./types";
import { bare } from "./util";

const DAY = 86_400_000;
/** A finished task stays in the list this long after its last change. */
export const FINISHED_DAYS = 7;
/** Rows before "Show all", and the most tasks whose comments are read. */
export const GAVE_LIMIT = 5;

export type GaveGroup = "waiting" | "going" | "review" | "finished";
export const GAVE_GROUPS: readonly GaveGroup[] = ["waiting", "going", "review", "finished"];
export const GAVE_LABEL: Record<GaveGroup, string> = { waiting: "Not started", going: "Under way", review: "In review", finished: "Finished lately" };

export interface GaveRow {
  task: OrgTask;
  group: GaveGroup;
  /** Who has it: a person, on this portal (`local`) or another one. */
  holder: { id: string; name: string; local: boolean };
  late: boolean;
}

/** Columns nobody has begun work in, by name: the org's task list does not say where a column stands on its board. */
const NOT_BEGUN = /^(?:to[ -]?do|not started|planned|ready|next|up next|backlog|ideas?|queued?|later|new|open|inbox|requests?)$/i;

/** Where an open task stands, from the column it is in. A column with a name of its own counts as under way. */
export function groupOf(t: OrgTask): GaveGroup {
  if (t.done) return "finished";
  if (t.approvalStatus === "pending" || isReviewColumn(t.columnName)) return "review";
  return NOT_BEGUN.test((t.columnName ?? t.column ?? "").trim()) ? "waiting" : "going";
}

/** The person who has a task that `me` gave them; null for the giver's own, a bot's, and anybody else's hand-over. */
function heldBy(t: OrgTask, me: string): GaveRow["holder"] | null {
  const by = t.assignedBy ? addressParts(t.assignedBy) : null, to = t.assignee ? addressParts(t.assignee) : null;
  if (by?.kind !== "user" || by.host !== null || by.id !== me || to?.kind !== "user") return null;
  const local = to.host === null;
  if (local && to.id === me) return null;
  return { id: to.id, name: t.assigneeLabel?.trim() || "Someone", local };
}

/** Open work first: what is late, then the longest without a change. Then what was finished lately, the newest first. */
export function gaveOut(tasks: readonly OrgTask[], meId: string, today: string, now: number): GaveRow[] {
  const me = bare(meId);
  const rows = tasks.flatMap((task): GaveRow[] => {
    const holder = heldBy(task, me);
    if (!holder || (task.done && !(now - (task.updatedAt ?? 0) < FINISHED_DAYS * DAY))) return [];
    return [{ task, group: groupOf(task), holder, late: isOverdue(task, today) }];
  });
  const at = (r: GaveRow) => r.task.updatedAt ?? 0;
  return rows.sort((a, b) => Number(a.group === "finished") - Number(b.group === "finished")
    || (a.group === "finished" ? at(b) - at(a) : Number(b.late) - Number(a.late) || at(a) - at(b))
    || a.task.title.localeCompare(b.task.title) || a.task.id.localeCompare(b.task.id));
}

/** The rows as they are drawn: a heading for each group that has any, in the order work moves. */
export const inGroups = (rows: readonly GaveRow[]): { group: GaveGroup; rows: GaveRow[] }[] =>
  GAVE_GROUPS.map((group) => ({ group, rows: rows.filter((r) => r.group === group) })).filter((g) => g.rows.length > 0);

/** "7 open, 2 finished lately": how much there is in all, beside the title. */
export function gaveWords(rows: readonly GaveRow[]): string {
  const done = rows.filter((r) => r.group === "finished").length, open = rows.length - done;
  return [open && `${open} open`, done && `${done} finished lately`].filter(Boolean).join(", ");
}

const midnight = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
const daysSince = (ms: number, now: number) => Math.max(0, Math.round((midnight(now) - midnight(ms)) / DAY));
/** "today", "yesterday", "5 days ago", "3 weeks ago". */
export function daysAgo(ms: number, now: number): string {
  const n = daysSince(ms, now);
  return n === 0 ? "today" : n === 1 ? "yesterday" : n < 21 ? `${n} days ago` : `${Math.floor(n / 7)} weeks ago`;
}
/** Only the last change is known, never when a task was finished, so that is what it says. */
export const changedWords = (t: OrgTask, now: number): string => (t.updatedAt ? `changed ${daysAgo(t.updatedAt, now)}` : "");
export const whereOf = (t: OrgTask): string => t.scope?.project?.name || t.scope?.workspace.name || "";

// ---------------------------------------------------------------- what was said about it

/** One line of what somebody wrote, with people named instead of the marks a comment keeps them in. */
export function plainLine(text: string, nameOf: (id: string) => string | undefined): string {
  const said = text.replace(/@\{(?:user:)?([^{}:\s]+)\}/g, (_, id: string) => nameOf(id) ?? "someone").replace(/\s+/g, " ").trim();
  return said.length > 160 ? `${said.slice(0, 159).trimEnd()}…` : said;
}

export const NO_ANSWER = "No answer yet";
export interface Said {
  /** What the row says under the task; empty when there is nothing to add. */
  words: string;
  /** Finished, and this person has not said yet whether it is what was needed. */
  look?: true;
}
const NOTHING: Said = { words: "" };
/**
 * What the comments say of a row besides how it is going: the words it was finished with, what this person said about them, who
 * has it, or that nobody answered yet. `undefined` when they were not read: then nothing is claimed.
 */
export function saidOf(row: GaveRow, comments: readonly HandoverComment[] | undefined, meId: string, now: number): Said {
  if (!comments || !row.holder.local) return NOTHING;
  const me = bare(meId), { id: to, name } = row.holder;
  const own = comments.filter((c) => !c.from).sort((a, b) => a.createdAt - b.createdAt), theirs = own.filter((c) => c.author.id === to);
  const named = (id: string) => (id === me ? "you" : id === to ? name : undefined);
  if (row.group === "finished") {
    const note = theirs.map(finishedNote).filter((x) => x !== undefined).at(-1), look = lookAt(row.task, own, true, { me, asker: askerIn(row.task) });
    if (look?.is === "good" && look.giver.id === me) return { words: look.asker ? "You said that this is it" : "You said that it looks good" };
    if (look?.is === "good" && look.asker) return { words: `${look.giver.name} asked for this and says this is it` };
    const wait = look?.is === "waiting" && look.giver.id === me ? { look: true as const } : {};
    return { words: note ? `${name}: ${plainLine(note, named)}` : "", ...wait };
  }
  const state = handoverState(own, to);
  // Finished once, and sent back: what the holder wrote since, or that this person said what is missing.
  const missing = own.filter((c) => c.author.id === me && lookedOver(c)?.word === "missing" && lookedOver(c)?.holder === to).at(-1);
  const answer = missing && theirs.filter((c) => c.createdAt >= missing.createdAt && !progressNote(c)).at(-1);
  if (answer && answer.createdAt !== state.answeredAt) return { words: `${name} answered ${daysAgo(answer.createdAt, now)}: ${plainLine(answer.body, named)}` };
  if (missing && !answer) return { words: `You said what is missing ${daysAgo(missing.createdAt, now)}` };
  if (state.answer === "taken") return { words: `${name} has this` };
  // Work that has begun is an answer of its own.
  return { words: row.group === "waiting" ? NO_ANSWER : "" };
}

/**
 * Whether this person may write a comment on the task, as the portal decides it (PORTAL_API § Roles): not a guest, not
 * someone who may only look at the workspace or project, unless they also manage it.
 */
export function mayAsk(row: GaveRow, workspaces: readonly MeWorkspace[], orgRole: string, operator = false): boolean {
  if (!row.holder.local) return false;
  if (operator || orgRole === "owner" || orgRole === "admin") return true;
  if (orgRole === "guest") return false;
  const ws = workspaces.find((w) => bare(w.id) === bare(row.task.workspaceId));
  const project = row.task.projectId ? ws?.projects.find((p) => bare(p.id) === bare(row.task.projectId)) : undefined;
  if (ws?.role === "admin" || project?.role === "manager") return true;
  if (ws?.role === "viewer" || project?.role === "viewer") return false;
  return !!(ws?.role || project?.role);
}

/** A task's comments are worth reading again when the task changed or a comment came or went (a comment alone does not touch `updatedAt`). */
export const commentsMark = (t: OrgTask): string => `${t.updatedAt ?? 0}:${t.commentCount ?? "?"}`;
