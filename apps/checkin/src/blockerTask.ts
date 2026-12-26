// One blocker becomes one task on the project's Board, however many people press. The room entry for that blocker is taken first
// (only if nobody else has), then the Board is asked whether it already has the task, then it is made, and the entry names it. A
// place that was taken and never finished is free again after a while; the look at the Board finds a task that was made after all.
import { sameWords } from "./checkinBody";
import { explain, type Task } from "./core";
import { abandoned, type Blocker, type TalkEntry, type TalkValue } from "./replies";

export interface TaskRoom {
  readonly status: string;
  get(id: string): TalkEntry | undefined;
  update(id: string, value: TalkValue, o?: { ifSeq?: number }): Promise<TalkEntry>;
  remove(id: string, o?: { ifSeq?: number }): Promise<void>;
}
export interface MakeTask {
  room: TaskRoom; blocker: Blocker; on: string; name: string;
  input: { title: string; notes: string };
  /** Whether the Board can be asked at all here. */
  offered(): Promise<boolean>;
  /** The Board's unfinished tasks. */
  open(): Promise<Pick<Task, "id" | "title">[]>;
  create(input: { title: string; notes: string }): Promise<unknown>;
  /** The person is still where they pressed. */
  current(): boolean;
  now?: () => number;
}
export type Outcome =
  /** `found`: the Board already had it, so it was linked. */
  | { is: "made"; found: boolean }
  /** Someone else has it: the entry says who, or which task it is. */
  | { is: "taken" }
  | { is: "gone" }
  | { is: "refused"; why: string };

const refused = (why: string): Outcome => ({ is: "refused", why });
const OFFLINE = "You are offline. No task was made. Try again when you are back online.";
/** Failures after which the task may be there all the same: only the answer was lost. */
const UNSURE = new Set(["timeout", "network_error", "upstream_error"]);
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown; code?: unknown } | null)?.collabCode ?? (e as { code?: unknown } | null)?.code ?? "");
const sentence = (e: unknown): string => { const s = explain(e).trim(); return /[.?!]$/.test(s) ? s : `${s}.`; };

function madeTask(answer: unknown): Pick<Task, "id" | "title"> | null {
  const t = (answer as { task?: { id?: unknown; title?: unknown } } | null)?.task;
  return t && typeof t.id === "string" && t.id ? { id: t.id, title: typeof t.title === "string" ? t.title : "" } : null;
}

export async function makeTask(o: MakeTask): Promise<Outcome> {
  const { room, blocker, on, name, input } = o, now = o.now ?? Date.now;
  if (room.status !== "live") return refused(OFFLINE);
  if (!await o.offered().catch(() => true)) return refused("Board isn’t available here, so no task was made.");
  if (!o.current()) return { is: "gone" };
  const before = room.get(blocker.key);
  if (before && !abandoned(before, now())) return { is: "taken" };
  const base = { kind: "task" as const, on, words: blocker.words, name };
  let place: TalkEntry;
  try { place = await room.update(blocker.key, { ...base, state: "making" }, { ifSeq: before?.seq ?? 0 }); }
  catch (e) {
    if (codeOf(e) === "collab_conflict") return { is: "taken" };
    return refused(codeOf(e) === "collab_too_large" ? "This project’s replies are full, so the task could not be noted here. No task was made." : `No task was made. ${sentence(e)}`);
  }
  const giveUp = () => room.remove(blocker.key, { ifSeq: place.seq }).catch(() => { /* free again after MAKING_MS */ });
  // Kept on this device only: nobody else knows yet, so two people could both go on. Taken back only over what was there before: a teammate's from meanwhile stays.
  if (place.pending) { await room.remove(blocker.key, { ifSeq: before?.seq ?? 0 }).catch(() => {}); return refused(OFFLINE); }
  if (!o.current()) { await giveUp(); return { is: "gone" }; }

  const words = sameWords(input.title);
  const look = async () => (await o.open()).find(t => sameWords(t.title) === words) ?? null;
  // Unreadable: the task is made as asked. A Board that is really out of reach refuses that too.
  let task = await look().catch(() => null);
  const found = !!task;
  if (!task) {
    if (!o.current()) { await giveUp(); return { is: "gone" }; }
    let failed: unknown;
    try { task = madeTask(await o.create(input)); } catch (e) { failed = e; }
    if (!task) {
      // The answer can be lost, or be an error from after the task was stored, so the Board has the last word.
      let read = true;
      task = await look().catch(() => { read = false; return null; });
      if (!task) {
        await giveUp();
        return refused(failed === undefined || !read || UNSURE.has(codeOf(failed)) ? "Mini could not confirm the task. Look on the Board before you try again." : `No task was made. ${sentence(failed)}`);
      }
    }
  }
  const made: TalkValue = { ...base, state: "made", task: task.id, title: (task.title.trim() || input.title).slice(0, 200) };
  try { await room.update(blocker.key, made, { ifSeq: place.seq }); }
  catch (e) {
    const theirs = room.get(blocker.key)?.value;
    if (theirs?.kind === "task" && theirs.state === "made") return { is: "made", found };
    if (codeOf(e) === "collab_closed") return { is: "gone" };
    return refused("The task is on the Board, but the link to it could not be saved here. Try again in a few minutes to link it.");
  }
  return { is: "made", found };
}
