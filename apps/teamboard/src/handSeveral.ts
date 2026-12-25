// Several tasks between two people at once: which of my tasks to offer, who gets how many, and each step done once. A task goes
// the way one hand-over does (HandOver.tsx): it is read, given by its holder's name so that nobody's change is undone, and
// then the note is posted. Every step says what happened to that one task. Pure: HandMany.tsx, HandedToMe.tsx and
// HandedBack.tsx draw it.
import { userAddress, type Address } from "@mini/types";
import { handoverBody } from "@mini/briefs/handover";
import { assignedUserId, bare, boardDoneColumn, daysUntil, explain } from "./core";
import type { BoardData, Comment, Ctx, MyTask, Person, Task } from "./core";
import type { BoardApi } from "./portal";
import { handOver } from "./room";
import { mayHaveSaved } from "./severalTasks";
import { tellOnce } from "./tellOnce";
import { waitingColumns } from "./waiting";

/** The most tasks one press hands over, and the most boards read to offer them. */
export const MOST = 50;
export const MOST_BOARDS = 24;
/** Due within this many days, today included, is ticked to begin with. */
export const SOON_DAYS = 14;
/** What a person types for one task, and for everyone. Both fit one comment with room to spare. */
export const LINE = 1000;

// ---------------------------------------------------------------- the boards the tasks are on

export const placeOf = (t: Pick<MyTask, "workspaceId" | "projectId">): string => `${bare(t.workspaceId)}/${bare(t.projectId)}`;
/** The context that reaches the board of `place`, as the shell gives it. */
export function placeCtx(ctx: Ctx, place: string): Ctx {
  const [workspace = "", project = ""] = place.split("/");
  return { ...(ctx.account ? { account: ctx.account } : {}), org: bare(ctx.org), workspace: ctx.account ? `${ctx.account}/${workspace}` : workspace, ...(project ? { project } : {}) };
}

export interface BoardFacts { write: boolean; people: Person[]; doneColumn: string | undefined; waiting: ReadonlySet<string> }
export function factsOf(d: BoardData): BoardFacts {
  const doneColumn = boardDoneColumn(d.board);
  return { write: d.can?.write === true, people: d.people ?? [], doneColumn, waiting: waitingColumns(d.board?.columns ?? [], doneColumn) };
}

// ---------------------------------------------------------------- what is offered

export interface WorkRow { task: MyTask; /** Who can take it: the others who work on its board. */ people: Person[]; doneColumn: string | undefined; /** Ticked to begin with. */ first: boolean }
export interface Work { rows: WorkRow[]; /** On boards the reader can only look at. */ lookOnly: number; /** On boards that could not be read. */ unread: number }

const byDueFirst = (a: MyTask, b: MyTask) => (a.due ?? "9").localeCompare(b.due ?? "9") || b.createdAt - a.createdAt;
/** My open tasks that I can give away, the ones due first. */
export function workOf(tasks: readonly MyTask[], boards: ReadonlyMap<string, BoardFacts>, meId: string, today: string): Work {
  const out: Work = { rows: [], lookOnly: 0, unread: 0 };
  let ticked = 0;
  for (const task of tasks.filter((t) => !t.done && assignedUserId(t) === meId).sort(byDueFirst)) {
    const board = boards.get(placeOf(task));
    if (!board) { out.unread++; continue; }
    if (!board.write) { out.lookOnly++; continue; }
    const people = board.people.filter((p) => p.id !== meId), days = daysUntil(task.due, today);
    const first = people.length > 0 && ticked < MOST && ((days !== null && days < SOON_DAYS) || !board.waiting.has(task.column));
    if (first) ticked++;
    out.rows.push({ task, people, doneColumn: board.doneColumn, first });
  }
  return out;
}

/** What is chosen for one task. */
export interface Choice { on: boolean; to: string; stands: string }
export const NO_CHOICE: Choice = { on: false, to: "", stands: "" };
export type Choices = Readonly<Record<string, Choice>>;
export const firstChoices = (rows: readonly WorkRow[]): Choices => Object.fromEntries(rows.map((r) => [r.task.id, { ...NO_CHOICE, on: r.first }]));

/** Everyone who can take at least one of the tasks. */
export function takers(rows: readonly WorkRow[]): Person[] {
  const by = new Map<string, Person>();
  for (const r of rows) for (const p of r.people) by.set(p.id, p);
  return [...by.values()];
}
/** `to` gets every task whose board they work on. The others keep whom they had. */
export const giveAll = (rows: readonly WorkRow[], choices: Choices, to: string): Choices =>
  Object.fromEntries(rows.map((r) => { const c = choices[r.task.id] ?? NO_CHOICE; return [r.task.id, r.people.some((p) => p.id === to) ? { ...c, to } : c]; }));

const chosen = (rows: readonly WorkRow[], choices: Choices) => rows.flatMap((r) => { const c = choices[r.task.id]; return c?.on ? [{ row: r, choice: c }] : []; });
export interface Told { /** Person and how many tasks, the most first. */ people: { id: string; n: number }[]; ticked: number; /** Ticked, with nobody to take it yet. */ open: number }
export function toldOf(rows: readonly WorkRow[], choices: Choices): Told {
  const on = chosen(rows, choices), n = new Map<string, number>();
  for (const { choice } of on) if (choice.to) n.set(choice.to, (n.get(choice.to) ?? 0) + 1);
  return { people: [...n].map(([id, count]) => ({ id, n: count })).sort((a, b) => b.n - a.n), ticked: on.length, open: on.filter((x) => !x.choice.to).length };
}
export const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
/** "Ben will be told about 4 tasks, Cy about 1 task." */
export const toldWords = (t: Told, nameOf: (id: string) => string): string =>
  t.people.map((p, i) => `${nameOf(p.id)} ${i ? "" : "will be told "}about ${tasksWord(p.n)}`).join(", ") + (t.people.length ? "." : "");

// ---------------------------------------------------------------- one task, given once

/** One task to pass from `from` to `to`, by the person who presses. */
export interface Pass {
  id: string; from: string; to: string; me: string; body: string;
  /** When it was first tried: a note posted since then is this one. */
  since: number;
  doneColumn?: string | undefined;
  /** Why it should not go after all, from the task as it is now. */
  unless?: (task: Task, comments: Comment[]) => string | null;
}
export type Step =
  | { at: "waiting" } | { at: "working" } | { at: "done" }
  /** The task went, its note did not. `gone`: somebody else has the task by now, so the note has nobody to tell. */
  | { at: "unsent"; error: string; unsure: boolean; gone?: boolean }
  /** Nothing was changed. `retry`: the same press may work later. */
  | { at: "kept"; why: string; retry: boolean; /** The answer was lost, so it may have gone after all. */ unsure?: boolean };
export type PassApi = Pick<BoardApi, "task" | "updateTask" | "addComment" | "comments">;

/** Whether what went wrong says something about this one task only, so that the next may still go. */
const thisOneOnly = (e: unknown): boolean => ["conflict", "not_found", "invalid_input", "forbidden"].includes(String((e as { code?: unknown } | null)?.code));
export function whyKept(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "not_found") return "It is not there any more, or you can no longer see it.";
  if (code === "forbidden") return "You can no longer change it.";
  return explain(e);
}
/** The address a refused change says is in its place, or undefined for any other failure. */
function takenBy(e: unknown): string | null | undefined {
  const d = (e as { detail?: { reason?: string; field?: string; current?: unknown } } | null)?.detail;
  return d?.reason === "field_conflict" && d.field === "assignee" ? (typeof d.current === "string" ? d.current : null) : undefined;
}
export const nowWith = (t: Pick<Task, "assignee" | "assigneeLabel">, me: string, nameOf: (id: string) => string): string => {
  const id = assignedUserId(t);
  return `${id === me ? "You have" : id ? `${nameOf(id)} has` : t.assignee || t.assigneeLabel ? "A bot has" : "Nobody has"} this task now, so it was left as it is.`;
};

const given = (t: Task, p: Pass): boolean => assignedUserId(t) === p.to && (!t.assignedBy || t.assignedBy === userAddress(p.me));

/**
 * Gives one task and posts its note. `again` is set when an earlier try may have arrived: then nothing that is already there is
 * done a second time. `goOn` is false when the next task would fail the same way.
 */
export async function passOne(api: PassApi, p: Pass, nameOf: (id: string) => string, again = false): Promise<{ step: Step; goOn: boolean }> {
  const kept = (why: string, retry = false, goOn = true, unsure = false) => ({ step: { at: "kept" as const, why, retry, ...(unsure ? { unsure } : {}) }, goOn });
  const to = userAddress(p.to);
  if (!to) return kept("That person cannot take it.");
  let here = false;
  try {
    const { task, comments } = await api.task(p.id);
    here = again && given(task, p);
    if (!here) {
      if (assignedUserId(task) !== p.from) return kept(nowWith(task, p.me, nameOf));
      if (p.doneColumn && task.column === p.doneColumn) return kept("It is finished now, so it was left as it is.");
      const why = p.unless?.(task, comments ?? []);
      if (why) return kept(why);
      const refused = await give(api, p, task, to);
      if (refused) return "now" in refused ? kept(nowWith({ assignee: refused.now as Address | null, assigneeLabel: null }, p.me, nameOf)) : kept(refused.why, refused.retry, refused.goOn, refused.unsure);
    }
  } catch (e) { return kept(whyKept(e), !thisOneOnly(e), thisOneOnly(e)); }
  // This person's other window may have given it to the same person a moment ago, which the Portal takes twice: its note is looked for first.
  return { step: await note(api, p, true), goOn: true };
}

/** Null once the task went, else who has it `now`, or why it did not go. */
async function give(api: PassApi, p: Pass, task: Task, to: Address): Promise<null | { now: string | null } | { why: string; retry: boolean; goOn: boolean; unsure?: boolean }> {
  try { await handOver(api, task, to); return null; }
  catch (e) {
    const now = takenBy(e);
    if (now !== undefined) return { now };
    if (!mayHaveSaved(e)) return { why: whyKept(e), retry: false, goOn: thisOneOnly(e) };
  }
  // The answer was lost, so the task itself says whether it went.
  const unsure = "The portal did not confirm it, so it may not have gone. Try again: nothing is done twice.";
  try {
    const { task: t } = await api.task(p.id);
    return given(t, p) ? null : assignedUserId(t) === p.from ? { why: unsure, retry: true, goOn: true, unsure: true } : { now: t.assignee ?? null };
  } catch { return { why: unsure, retry: true, goOn: false, unsure: true }; }
}

const note = async (api: PassApi, p: Pass, check: boolean): Promise<Step> => {
  const said = await tellOnce(api, { taskId: p.id, body: p.body, meId: p.me, since: p.since, check });
  return said.ok ? { at: "done" } : { at: "unsent", error: said.error, unsure: said.unsure };
};
/** The note alone, once more. */
export async function noteAgain(api: PassApi, p: Pass, was: Extract<Step, { at: "unsent" }>): Promise<Step> {
  try { if (!given((await api.task(p.id)).task, p)) return { ...was, gone: true }; }
  catch (e) { return { ...was, error: whyKept(e) }; }
  return note(api, p, was.unsure);
}

/** One comment to the person a task is with, or from them: nothing about the task changes. `there` is null when it is no longer needed. */
export async function sayOne(api: PassApi, p: { id: string; holder: string; me: string; body: string; since: number; again: boolean; there?: (task: Task, comments: Comment[]) => boolean; /** Why it should not be said after all. */ unless?: Pass["unless"] }, nameOf: (id: string) => string): Promise<{ step: Step; goOn: boolean }> {
  try {
    const { task, comments } = await api.task(p.id);
    if (assignedUserId(task) !== p.holder) return { step: { at: "kept", why: nowWith(task, p.me, nameOf), retry: false }, goOn: true };
    if (p.there?.(task, comments ?? [])) return { step: { at: "done" }, goOn: true };
    const why = p.unless?.(task, comments ?? []);
    if (why) return { step: { at: "kept", why, retry: false }, goOn: true };
  } catch (e) { return { step: { at: "kept", why: whyKept(e), retry: !thisOneOnly(e) }, goOn: thisOneOnly(e) }; }
  const said = await tellOnce(api, { taskId: p.id, body: p.body, meId: p.me, since: p.since, check: p.again });
  return { step: said.ok ? { at: "done" } : { at: "kept", why: said.error, retry: true, ...(said.unsure ? { unsure: true } : {}) }, goOn: true };
}

// ---------------------------------------------------------------- one after another

export const NOT_TRIED = "Not tried yet, because the one before it could not go through.";
export const STOPPED = "Not tried, because you stopped.";
/**
 * Works through `ids` one at a time. `may` is asked before each and may wait; when it says no, or a failure would meet every
 * other task too, the rest are kept with the reason and can be tried again.
 */
export async function inTurn(ids: readonly string[], one: (id: string) => Promise<{ step: Step; goOn: boolean }>, say: (id: string, step: Step) => void, may: () => Promise<boolean>): Promise<void> {
  for (const [i, id] of ids.entries()) {
    const go = await may();
    let on = go;
    if (go) {
      say(id, { at: "working" });
      const r = await one(id);
      say(id, r.step);
      on = r.goOn;
    }
    if (on) continue;
    for (const left of ids.slice(go ? i + 1 : i)) say(left, { at: "kept", why: go ? NOT_TRIED : STOPPED, retry: true });
    return;
  }
}

export type Steps = Readonly<Record<string, Step>>;
export interface Count { done: number; unsent: number; kept: number; retry: number; left: number }
export function countOf(steps: Steps): Count {
  const all = Object.values(steps), n = (f: (s: Step) => boolean) => all.filter(f).length;
  return { done: n((s) => s.at === "done"), unsent: n((s) => s.at === "unsent"), kept: n((s) => s.at === "kept"), retry: n((s) => s.at === "kept" && s.retry), left: n((s) => s.at === "waiting" || s.at === "working") };
}
/** How it went, in one line, when nothing is left to do. */
export const endWords = (c: Count): string => [
  c.done ? `${tasksWord(c.done)} handed over.` : c.unsent ? "" : "Nothing was handed over.",
  c.unsent ? `${tasksWord(c.unsent)} ${c.unsent === 1 ? "went" : "went over"} without ${c.unsent === 1 ? "its note" : "their notes"}.` : "",
  c.kept && (c.done || c.unsent) ? `${tasksWord(c.kept)} ${c.kept === 1 ? "was" : "were"} not changed.` : "",
].filter(Boolean).join(" ");

export const noteFor = (c: Choice, know: string): string => handoverBody(c.to, { stands: c.stands, know });

// ---------------------------------------------------------------- what was handed to me

/** A hand-over older than this is no longer news. */
const RECENT_MS = 30 * 86_400_000;
/** My tasks that may be part of one hand-over: given by the same person, two or more, lately, with something written on them. */
export function groupsFor(tasks: readonly MyTask[], meId: string, now: number): MyTask[][] {
  const by = new Map<string, MyTask[]>();
  for (const t of tasks) {
    const from = t.assignedBy ?? "";
    if (t.done || assignedUserId(t) !== meId || !from.startsWith("user:") || from === userAddress(meId) || !(t.commentCount > 0) || now - t.updatedAt > RECENT_MS) continue;
    by.set(from, [...(by.get(from) ?? []), t]);
  }
  return [...by.values()].filter((g) => g.length > 1).sort((a, b) => Math.max(...b.map((t) => t.updatedAt)) - Math.max(...a.map((t) => t.updatedAt)));
}
