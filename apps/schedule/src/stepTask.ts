// "Make it a task": one next step becomes one task on the Board, however many people press. The step's own entry (k~, cameOfIt.ts)
// is taken first, only if nobody else has it; then the task is made; then the entry names it. A place that was taken and never
// finished is free again after a while, and then the Board is asked first whether that task was made after all. Pure: TalkView.tsx
// gives it the room and the Board.
import { LINE_MAX, abandoned, taskId, type NextStep, type StepTask } from "./cameOfIt";
import { dayFromKey } from "./model";
import type { TalkEntry } from "./talk";

export const MAKE_TASK = "teamboard.task.create.v1", LIST_TASKS = "teamboard.tasks.list.v1", BOARD_APP = "dev.mini.teamboard";

export interface TaskInput { title: string; notes: string; assignee?: string; due?: string }
export interface StepRoom {
  readonly status: string;
  get(id: string): TalkEntry | undefined;
  update(id: string, value: StepTask, o?: { ifSeq?: number }): Promise<TalkEntry>;
  remove(id: string, o?: { ifSeq?: number }): Promise<void>;
}
export type Made = { is: "made" } | { is: "taken" } | { is: "gone" } | { is: "refused"; why: string };

/** What the Board is given. A name that was only typed is nobody the Board knows, so then the notes say who. */
export function taskInput(step: Pick<NextStep, "text" | "who" | "due">, meeting: { title: string; when: string }): TaskInput {
  const typed = step.who.id.startsWith("name:");
  return {
    title: step.text.slice(0, LINE_MAX), notes: `From “${meeting.title}”, ${meeting.when}.${typed ? ` For ${step.who.name}.` : ""}`,
    ...(typed ? {} : { assignee: `user:${step.who.id}` }), ...(step.due && dayFromKey(step.due) !== null ? { due: step.due } : {}),
  };
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const words = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
const madeId = (answer: unknown): string | null => { const id = rec(rec(answer)?.task)?.id; return typeof id === "string" && id ? id : null; };
/** The task with these words that was made since then. The Board's clock may be a little behind. */
export function taskSince(list: unknown, title: string, since: number): string | null {
  const tasks = rec(list)?.tasks;
  const found = (Array.isArray(tasks) ? tasks : []).map(rec).find((t) => typeof t?.id === "string" && typeof t.title === "string" && words(t.title) === words(title)
    && (typeof t.updatedAt !== "number" || t.updatedAt >= since - 60_000));
  return found ? String(found.id) : null;
}

const OFFLINE = "You are offline, so no task was made. Try again when you are back online.";
const refused = (why: string): Made => ({ is: "refused", why });
const codeOf = (e: unknown): string => { const o = rec(e) ?? {}; return String((e as { collabCode?: unknown } | null)?.collabCode ?? o.code ?? (e as { code?: unknown } | null)?.code ?? ""); };
/** Failures after which the task may be there all the same: only the answer was lost. */
const LOST = new Set(["timeout", "network_error", "upstream_error"]);
const sentence = (e: unknown): string => { const s = (e instanceof Error ? e.message : String(e)).trim(); return /[.?!]$/.test(s) ? s : `${s}.`; };

export async function makeTask(o: {
  room: StepRoom; step: Pick<NextStep, "id">; input: TaskInput; name: string;
  create(input: TaskInput): Promise<unknown>;
  /** What the Board lists now. */
  list(): Promise<unknown>;
  /** The page is still where the button was pressed. */
  current(): boolean;
  now?: () => number;
}): Promise<Made> {
  const { room, input, name } = o, now = o.now ?? Date.now, id = taskId(o.step.id);
  if (room.status !== "live") return refused(OFFLINE);
  if (!room.get(o.step.id)) return refused("That step was removed a moment ago.");
  const before = room.get(id);
  if (before && !abandoned(before, now())) return { is: "taken" };
  let place: TalkEntry;
  try { place = await room.update(id, { state: "making", name }, { ifSeq: before?.seq ?? 0 }); }
  catch (e) { return codeOf(e) === "collab_conflict" ? { is: "taken" } : refused(`No task was made. ${sentence(e)}`); }
  const giveUp = () => room.remove(id, { ifSeq: place.seq }).catch(() => { /* free again after MAKING_MS */ });
  // Kept on this device only: nobody else knows yet, so two people could both go on.
  if (place.pending) { await room.remove(id, { ifSeq: before?.seq ?? 0 }).catch(() => {}); return refused(OFFLINE); }
  if (!o.current()) { await giveUp(); return { is: "gone" }; }

  const since = before?.at ?? place.at ?? now();
  const look = async () => taskSince(await o.list(), input.title, since);
  // Somebody started this before and never said how it ended: the task may be there.
  let task = before ? await look().catch(() => null) : null;
  if (!task) {
    if (!o.current()) { await giveUp(); return { is: "gone" }; }
    let failed: unknown;
    try { task = madeId(await o.create(input)); } catch (e) { failed = e; }
    if (!task && (failed === undefined || LOST.has(codeOf(failed)))) {
      task = await look().catch(() => null);
      if (!task) { await giveUp(); return refused("Mini could not confirm the task. Look on the Board before you try again."); }
    }
    if (!task) { await giveUp(); return refused(`No task was made. ${sentence(failed)}`); }
  }
  const made: StepTask = { state: "made", name, task };
  try { await room.update(id, made, { ifSeq: place.seq }); }
  catch (e) {
    if ((room.get(id)?.value as StepTask | undefined)?.state === "made") return { is: "made" };
    return codeOf(e) === "collab_closed" ? { is: "gone" } : refused("The task is on the Board, but this step could not be marked. Look there before you make another.");
  }
  return { is: "made" };
}
