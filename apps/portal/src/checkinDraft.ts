// "Start from what happened" in the check-in dialog: what moved since the last check-in, what is next and what is in the way,
// from the records every member of the project can see. Pure; sections/ProjectSheet.tsx reads, draws and puts it in the box.
// Nothing here posts anything: it is text for the person to read, change and post.
//
// A task has no "finished at", so finished means done and changed since then, as gaveOut.ts reads it. Who closed a milestone
// is not in the data either, so nobody is named for one.
import { groupOf, plainLine } from "./gaveOut";
import { evidenceIsCurrent, ofProject } from "./projectHome";
import { HEALTH_LABEL, UPDATE_MAX_BODY, deriveHealth, isBotTask, isDay, isDueSoon, isOverdue, milestoneOverdue, type ProjectRow } from "./projects";
import type { Milestone, OrgTask, ProjectHealth, SnapshotMeta } from "./types";
import { bare, plural } from "./util";

const DAY = 86_400_000;
/** Without a check-in to count from. */
export const FIRST_DAYS = 7;
/** An older check-in is not a useful start any more: a month of work does not fit in a few lines. */
export const MAX_DAYS = 30;
/** Things named in each list before "and 3 more". */
export const LIST_MAX = 5;

export interface DraftInput {
  projectId: string;
  /** Null for a part that could not be read: it is left out, and the line says so. */
  tasks: readonly OrgTask[] | null;
  milestones: readonly Milestone[] | null;
  snapshots: readonly SnapshotMeta[] | null;
  /** When the latest check-in was posted, if there is one. */
  lastPosted?: number | null;
  today: string;
  now: number;
}
export interface Happened {
  since: number;
  /** One line for each thing, the ones to name first. */
  moved: string[]; next: string[]; inWay: string[];
  finished: number; closed: number; shared: number; blocked: number; overdue: number;
  /** What could not be read, in words. */
  unread: string[];
}

const time = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
/** The time to count from: the last check-in, a week ago when there was none, and never more than a month back. */
export const draftSince = (lastPosted: number | null | undefined, now: number): number =>
  Math.max(now - MAX_DAYS * DAY, time(lastPosted) ? Math.min(lastPosted, now) : now - FIRST_DAYS * DAY);

/** Without control and text-direction marks: they could make a line read as something else. */
export const noMarks = (text: string): string => text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]|(?!\s)\p{Cc}/gu, "");
/** One line of what a teammate wrote. */
const said = (text: unknown, otherwise: string): string =>
  (typeof text === "string" ? plainLine(noMarks(text), () => undefined) : "") || otherwise;
const shortDay = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
/** Real days, not "in 3 days": the check-in is read later than it is written. */
const dueDay = (day: string | null | undefined) => (day ? shortDay(new Date(`${day}T00:00:00`)) : "");
const holder = (t: OrgTask) => { const name = said(t.assigneeLabel, ""); return name ? ` (${name}${isBotTask(t) ? ", bot" : ""})` : ""; };
const nameOf = (t: OrgTask) => `${said(t.title, "Untitled task")}${holder(t)}`;

/** `blocked` is the portal's own word on it; an older one sends only what the task waits on. A column called Blocked says it too. */
const columnOf = (t: OrgTask) => { const c = t.columnName ?? t.column; return typeof c === "string" ? c.trim() : ""; };
const isBlocked = (t: OrgTask) => !t.done && ((typeof t.blocked === "boolean" ? t.blocked : !!t.blockedBy?.length) || /^blocked$/i.test(columnOf(t)));
/** Under way by its column. A task whose column is not known, or is one for waiting, is not said to be. */
const isGoing = (t: OrgTask) => { const c = columnOf(t); return !!c && !/^(?:on hold|paused|waiting)$/i.test(c) && groupOf({ ...t, columnName: c }) === "going"; };

interface Dated { line: string; day: string }
const byDay = (a: Dated, b: Dated) => a.day.localeCompare(b.day) || a.line.localeCompare(b.line);
const NO_DAY = "9999-12-31";

export function whatHappened(input: DraftInput): Happened {
  const { today, now } = input, since = draftSince(input.lastPosted, now), pid = bare(input.projectId);
  const lately = (at: unknown) => time(at) && at > since;
  const newest = <T,>(at: (x: T) => number | null | undefined) => (a: T, b: T) => (at(b) ?? 0) - (at(a) ?? 0);
  // A due day that is not a real one is read as none.
  const tasks = ofProject(input.tasks ?? [], pid).map((t) => (t.due && !isDay(t.due) ? { ...t, due: null } : t));
  const milestones = (input.milestones ?? []).filter((m) => !m.projectId || bare(m.projectId) === pid).map((m) => (m.dueDate && !isDay(m.dueDate) ? { ...m, dueDate: null } : m));

  const finished = tasks.filter((t) => t.done && lately(t.updatedAt)).sort(newest((t) => t.updatedAt));
  const closed = milestones.filter((m) => m.status === "closed" && lately(m.updatedAt)).sort(newest((m) => m.updatedAt));
  const shared = ofProject(input.snapshots ?? [], pid).filter((s) => lately(s.createdAt) && evidenceIsCurrent(s, now)).sort(newest((s) => s.createdAt));

  const blocked = tasks.filter(isBlocked), late = tasks.filter((t) => isOverdue(t, today) && !isBlocked(t));
  const lateMilestones = milestones.filter((m) => milestoneOverdue(m, today));
  const inWay: Dated[] = [
    ...blocked.map((t) => ({ day: t.due ?? NO_DAY, line: `${nameOf(t)}, blocked${isOverdue(t, today) ? `, was due ${dueDay(t.due)}` : ""}` })),
    ...late.map((t) => ({ day: t.due ?? NO_DAY, line: `${nameOf(t)}, was due ${dueDay(t.due)}` })),
    ...lateMilestones.map((m) => ({ day: m.dueDate ?? NO_DAY, line: `Milestone ${said(m.title, "without a name")}, was due ${dueDay(m.dueDate)}` })),
  ];
  const next: Dated[] = [
    ...tasks.filter((t) => !t.done && !isBlocked(t) && !isOverdue(t, today) && (isDueSoon(t, today) || isGoing(t)))
      .map((t) => ({ day: t.due ?? NO_DAY, line: `${nameOf(t)}${t.due ? `, due ${dueDay(t.due)}` : ""}` })),
    ...milestones.filter((m) => m.status !== "closed" && isDueSoon({ due: m.dueDate } as OrgTask, today))
      .map((m) => ({ day: m.dueDate ?? NO_DAY, line: `Milestone ${said(m.title, "without a name")}, due ${dueDay(m.dueDate)}` })),
  ];
  return {
    since,
    // A milestone is the bigger news, and there are few of them.
    moved: [
      ...closed.map((m) => `Milestone ${said(m.title, "without a name")} closed`),
      ...finished.map(nameOf),
      ...shared.map((s) => `${said(s.title, "Untitled item")}, shared${said(s.authorName, "") && ` by ${said(s.authorName, "")}`}`),
    ],
    next: next.sort(byDay).map((x) => x.line), inWay: inWay.sort(byDay).map((x) => x.line),
    finished: finished.length, closed: closed.length, shared: shared.length, blocked: blocked.length, overdue: late.length + lateMilestones.length,
    unread: [!input.tasks && "the tasks", !input.milestones && "the milestones", !input.snapshots && "what was shared"].filter((w): w is string => !!w),
  };
}

export const foundAny = (h: Happened): boolean => h.moved.length + h.next.length + h.inWay.length > 0;

/** "since 12 Dec", or "since today at 14:10". */
export function sinceDay(since: number, now: number): string {
  const d = new Date(since);
  return d.toDateString() === new Date(now).toDateString() ? `since today at ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : `since ${shortDay(d)}`;
}

/** "4 finished, 2 shared since 12 Dec. 3 next, 1 blocked." What is blocked now is not said to be blocked since then. */
export function happenedWords(h: Happened, now: number): string {
  const when = sinceDay(h.since, now);
  const moved = [h.closed && `${plural(h.closed, "milestone")} closed`, h.finished && `${h.finished} finished`, h.shared && `${h.shared} shared`].filter(Boolean).join(", ");
  const ahead = [h.next.length && `${h.next.length} next`, h.blocked && `${h.blocked} blocked`, h.overdue && `${h.overdue} overdue`].filter(Boolean).join(", ");
  const names = h.unread;
  const unread = names.length ? `Could not read ${names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]}.` : "";
  // A part that was not read may hold something, so then nothing is said to be missing.
  const none = names.length ? "" : ahead ? `Nothing finished or shared ${when}.` : `Nothing recorded ${when}`;
  return [moved ? `${moved} ${when}.` : none, ahead && `${ahead}.`, unread].filter(Boolean).join(" ");
}

/** The three short lists as a person would send them, within `room` characters; empty when not even one of each fits. */
export function happenedText(h: Happened, room = UPDATE_MAX_BODY): string {
  const parts = ([["What moved", h.moved], ["What is next", h.next], ["What is in the way", h.inWay]] as const).filter(([, lines]) => lines.length > 0);
  for (let most = LIST_MAX; most > 0; most--) {
    const text = parts.map(([title, lines]) =>
      [title, ...lines.slice(0, most).map((l) => `- ${l}`), ...(lines.length > most ? [`- and ${lines.length - most} more`] : [])].join("\n")).join("\n\n");
    if (text.length <= room) return text;
  }
  return "";
}

/** The box with the lists under what it already says; null when there is no room for them. */
export function addHappened(body: string, h: Happened): string | null {
  const above = body.trim() ? `${body.trimEnd()}\n\n` : "";
  const text = happenedText(h, UPDATE_MAX_BODY - above.length);
  return text ? above + text : null;
}

/** What the open work says about the health, by the one rule there is for it. Null when it says what is chosen, or the counts are not known. */
export function healthHint(row: Pick<ProjectRow, "open" | "overdue" | "targetDate" | "countsFrom">, tasksKnown: boolean, chosen: ProjectHealth, today: string): string | null {
  if (!tasksKnown && row.countsFrom !== "server") return null;
  const health = deriveHealth(row, today);
  return health === chosen ? null : `Overdue work and the target date point to: ${HEALTH_LABEL[health]}.`;
}

/** The `ask.agent` data for "Ask the Agent to word it". It arrives there as a question that is not sent; the draft rides along as
 *  quoted text, because titles in it were written by other people. */
export const wordingAsk = (project: string, body: string) => ({
  prompt: `Word the attached check-in for the project ${said(project, "I am working on")}. Keep it short and plain, keep every fact as it is and add none. Answer with the text only, so I can copy it into the check-in.`,
  attachments: [{ kind: "text", title: "Check-in draft", text: body.trim() }],
});
