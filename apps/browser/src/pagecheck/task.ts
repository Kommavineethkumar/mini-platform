// A failed page check as a task, and saying on that task when the check passes again: the live half. The words are in core/task.ts,
// what is remembered in checks.ts, the dialog and the lines under a result in ui/TaskViews.tsx. Nothing leaves but on a press: the
// dialog shows what goes before "Add task", and nothing is said on a task before "Say so on the task". Each press reads the check, its
// result and the workspace as they are then.
import { signal } from "@preact/signals";
import { BOARD_APP, boardTaskId } from "../core/boardTask";
import { BOARD_COMMENT, passesAgain, placeOf, taskNotes, taskTitle, typedTitle } from "./core/task";
import type { LastRun, Picture } from "./core/store";
import { checkById, forgetTask, keepTask, panel, picture, runs, tasks, workspace } from "./checks";
import { invokeWaiting, keepInFiles, keepProblem, type KeepInput } from "../markup/files";
import { pictureName, readKept } from "../markup/out";
import { quietToast } from "../live";
import { mini } from "../mini";

type Sent = { ok: boolean; status?: string; handler?: unknown; output?: unknown; error?: { message?: string } };
export interface TaskDeps {
  task(data: { title: string; notes: string }): Promise<Sent>;
  /** Rejects with what `keepProblem` can say in words. */
  keep(input: KeepInput): Promise<unknown>;
  comment(input: { id: string; body: string }): Promise<unknown>;
  note(text: string): void;
  now(): number;
}
const live: TaskDeps = {
  task: (data) => mini.intents.send({ intent: "create.task", data }),
  keep: keepInFiles,
  comment: (input) => invokeWaiting(BOARD_COMMENT, input),
  note: (text) => { quietToast(text); },
  now: () => Date.now(),
};

export const whenSaid = (at: number): string => new Date(at).toLocaleString([], { dateStyle: "long", timeStyle: "short" });

/** The dialog: the failure as it was when it was opened, so what is shown is what goes. */
export interface TaskAsk {
  checkId: string; workspace: string | undefined; name: string; last: LastRun; title: string;
  shot: Picture | null;
  /** The name the picture is offered to Files under. */
  file: string;
  /** Where Files put it, so trying again does not keep it twice. */
  kept?: string;
  busy?: true;
  /** What went wrong. `without`: it can go on without the picture. */
  problem?: { text: string; without?: true };
}
export const taskAsk = signal<TaskAsk | null>(null);
/** Checks whose task waits for the person's own OK in Requests, with the time of the run it is about. Not kept: nobody tells the Browser what they answered. */
export const waiting = signal<Readonly<Record<string, number>>>({});
/** Saying that a check passes again, by check, for the run at `at`. */
export interface Saying { at: number; busy?: true; done?: true; problem?: string }
export const saying = signal<Readonly<Record<string, Saying>>>({});

/** Open the dialog on a check's last failure. */
export async function askTask(id: string): Promise<void> {
  const ws = workspace(), last = runs.peek()[id]?.last;
  if (!last || last.ok || last.stopped || taskAsk.peek()) return;
  const shot = last.hasPicture ? await picture(id) : null;
  const c = checkById(id), p = panel.peek();
  // Meanwhile it was run again, deleted or put away, or the workspace changed.
  if (!c || taskAsk.peek() || workspace() !== ws || runs.peek()[id]?.last?.at !== last.at || p?.view !== "check" || p.id !== id) return;
  const at = last.steps.findIndex((s) => s.state === "failed") + 1;
  taskAsk.value = {
    checkId: id, workspace: ws, name: c.name, last, title: taskTitle(c.name, last.said),
    // A picture newer than this result belongs to a later run.
    shot: shot && shot.at <= last.at ? shot : null,
    file: pictureName({ title: `${c.name.slice(0, 45)}${at ? `, step ${at}` : ""}`, remarks: [] }, shot?.mime ?? "image/jpeg", new Date(last.at)),
  };
}
export const closeTaskAsk = (): void => { taskAsk.value = null; };

/** What would go now. The picture's place is Files' own answer once it is there; until then, where it is going to be. */
export const taskWords = (a: TaskAsk, words: string, withPicture: boolean) =>
  taskNotes(a.name, a.last, whenSaid(a.last.at), words, a.shot && withPicture ? a.kept ?? `Pictures/${a.file}` : null);

/** Whether the dialog still speaks of the check's last result, here. */
export const taskStale = (a: TaskAsk): "gone" | "again" | null =>
  workspace() !== a.workspace || !checkById(a.checkId) ? "gone" : runs.peek()[a.checkId]?.last?.at !== a.last.at ? "again" : null;
export const STALE = {
  gone: "This page check is no longer here, so no task was added.",
  again: "This page check has run again, so no task was added. Close this and look at the new result.",
  closed: "The page check was put away while its picture was being kept, so no task was added.",
} as const;

/** "Add task": the picture goes to Files first, then the task says where it is. */
export async function addCheckTask(typed: string, words: string, withPicture: boolean, d: TaskDeps = live): Promise<void> {
  const a = taskAsk.peek(), title = typedTitle(typed);
  if (!a || a.busy || !title) return;
  let now: TaskAsk = { ...a, busy: true, problem: undefined };
  const put = (next: TaskAsk) => { now = next; taskAsk.value = next; };
  put(now);
  const open = () => taskAsk.peek() === now;
  const stop = (problem?: TaskAsk["problem"]) => { if (open()) put({ ...now, busy: undefined, problem }); else if (problem) d.note(problem.text); };
  const early = taskStale(a);
  if (early) { stop({ text: STALE[early] }); return; }

  if (a.shot && withPicture && !a.kept) {
    let answer: unknown, failed: unknown;
    try { answer = await d.keep({ name: a.file, mediaType: a.shot.mime, data: a.shot.data }); } catch (e) { failed = e; }
    const kept = readKept(answer);
    // Closed by a run, another workspace or a deleted check while the picture was on its way: no task about something else.
    const late = taskStale(a) ?? (open() ? null : "closed");
    if (late) { stop({ text: STALE[late] }); return; }
    if (!kept) { stop({ text: `Couldn't keep the picture in Files. ${keepProblem(failed)}`, without: true }); return; }
    put({ ...now, kept: kept.path });
  }

  let r: Sent;
  try { r = await d.task({ title, notes: taskWords(now, words, withPicture).notes }); }
  catch { stop({ text: "Mini couldn't confirm that the task was added. Look at your tasks before trying again." }); return; }
  if (!r.ok && r.status !== "pending") { stop(r.status === "cancelled" ? undefined : { text: r.error?.message ?? "Couldn't add the task." }); return; }
  if (open()) closeTaskAsk();
  if (!r.ok) d.note("The task is waiting for your answer in Requests.");
  // In another workspace by now, or the check is gone: there is nothing here to remember the task with.
  const here = workspace() === a.workspace && !!checkById(a.checkId);
  if (!r.ok) { if (here) waiting.value = { ...waiting.peek(), [a.checkId]: a.last.at }; return; }
  const id = boardTaskId(r), stored = !here || await keepTask(a.checkId, { ...(id ? { id } : {}), title, at: d.now(), failedAt: placeOf(a.last) });
  // That it was added is said by Mini itself, which delivered it.
  if (!stored) d.note("Task added. This page check couldn't keep it in mind, so its link goes when the Browser closes.");
}

/** Why nothing was said on the task, as a sentence. Never another program's own words. */
export function commentProblem(e: unknown): string {
  const { code, message = "" } = (e ?? {}) as { code?: string; message?: string };
  if (code === "not_found" && !/installed app|no action/i.test(message)) return "That task is no longer on the board.";
  if (code === "forbidden") return "Your access to this board is view only.";
  if (code === "upstream_error" || code === "unauthenticated" || code === "rate_limited") return "The board could not be reached. Check your connection, then try again.";
  if (code === "not_found" || code === "denied_by_rule" || code === "request_denied" || code === "request_expired") return keepProblem(e, "Board");
  return "Mini couldn't confirm that it was said. Look at the task before trying again.";
}

/** "Say so on the task": one comment, on this press alone. After it the task is let go, so a later failure can become a new one. */
export async function sayPasses(id: string, d: TaskDeps = live): Promise<void> {
  const c = checkById(id), t = tasks.peek()[id], last = runs.peek()[id]?.last, ws = workspace();
  if (!c || !t?.id || !last?.ok || saying.peek()[id]?.busy) return;
  const at = last.at, say = (s: Omit<Saying, "at">) => { if (workspace() === ws) saying.value = { ...saying.peek(), [id]: { at, ...s } }; };
  const mark: Saying = { at, busy: true };
  saying.value = { ...saying.peek(), [id]: mark };
  try { await d.comment({ id: t.id, body: passesAgain(c.name, whenSaid(at)) }); }
  catch (e) {
    const text = `Couldn't say so on the task. ${commentProblem(e)}`;
    if (workspace() === ws) say({ problem: text }); else { drop(id, mark); d.note(text); }
    return;
  }
  if (workspace() !== ws) { drop(id, mark); await forgetTask(id, ws); d.note("Said on the task."); return; }
  say({ done: true });
  // Another window can have remembered a newer task meanwhile.
  if (tasks.peek()[id]?.id === t.id) await forgetTask(id);
}
const drop = (id: string, mark: Saying): void => { if (saying.peek()[id] === mark) { const { [id]: _gone, ...rest } = saying.peek(); saying.value = rest; } };

/** Put the offer away without saying anything. */
export const leaveUnsaid = (id: string): void => { if (!saying.peek()[id]?.busy) void forgetTask(id); };

/** Open the task in Board. */
export function openTask(id: string): void {
  void Promise.resolve().then(() => mini.ui.openView({ app: BOARD_APP, view: "main", params: { task: id } })).catch(() => { mini.ui.toastError("Couldn't open Board. Check that it is installed and on."); });
}
