// Looking over work that somebody finished: whoever gave the task says that it looks good, or what is missing, and then the
// task goes back to its holder. Shared by Board and Portal, which pass their own reads and writes in and draw it themselves.
//
// "Not finished yet" is two writes. The task goes first, and only out of Done and from the person the reader saw it with: the
// portal refuses both in one step when a teammate was faster. Only then is its holder told, so they never read that a task is
// back while it is still in Done. If the words fail after that they stay here, the task is known to be open, and the next press
// sends the words alone.
//
// Work that somebody asked for with a request form is looked over by them too: "This is it" or "Not quite". They answer with the
// same two comments, also when nobody wrote "Finished", and their answer settles it for whoever gave the task out.
import { addressParts } from "@mini/types";
import { reasonOf, unclear, type CommentPorts, type HandedTask, type TaskComment } from "./answer";
import { answerAt, begin, forget, sendAnswer, setAnswer } from "./answerStore";
import { askedRound, askerGoodBody, askerNotYetBody, finishedRound, handoverOf } from "./handover";

export interface LookTask extends HandedTask { id: string; column?: string | undefined }
export interface LookBoard { columns: readonly { id: string; name: string }[]; doneColumn: string | undefined }

const localUser = (a: unknown): string | undefined => { const p = typeof a === "string" ? addressParts(a) : null; return p?.kind === "user" && p.host === null ? p.id : undefined; };

export interface Look {
  /** `waiting`: finished, and whoever gave it has not said anything yet. `missing`: open again, with what is missing. */
  is: "waiting" | "good" | "missing";
  holder: { id: string; name: string };
  giver: { id: string; name: string };
  /** The "Finished" note, and what was done in its words. */
  note: string; what: string; at: number;
  /** What is missing, and the comment that says it. */
  missing: string; answer?: string;
  /** `giver` asked for the work with a request form: the words are theirs. `note` is "" when nobody wrote one, and `holder.id` when nobody has the task. */
  asker?: true;
}
/** Who reads it, and who asked for the task with a request form. */
export interface LookWho { me: string; asker?: string | undefined }
/** Where a task stands between the two of them. Undefined when nobody gave it to anybody, or its holder never said that it is finished. */
export function lookAt(task: HandedTask, comments: readonly TaskComment[], done: boolean, who?: LookWho): Look | undefined {
  const asked = who?.asker ? askedLook(task, comments, done, who.asker) : undefined, given = givenLook(task, comments, done);
  if (!asked) return given;
  // What the asker said counts for everybody. Until then each of the two is asked for themselves, and one who is both is asked once.
  return asked.is !== "waiting" || !given || who?.me === who?.asker || given.giver.id === who?.asker ? asked : given;
}
function askedLook(task: HandedTask, comments: readonly TaskComment[], done: boolean, asker: string): Look | undefined {
  const holder = localUser(task.assignee);
  if (holder === asker) return undefined;
  const { note, answer, since } = askedRound(comments, asker, { holder, giver: localUser(task.assignedBy) }), is = done ? (answer?.word === "good" ? "good" : "waiting") : answer?.word === "missing" ? "missing" : undefined;
  if (!is) return undefined;
  const name = (id: string) => comments.find((c) => c.author.id === id)?.author.name;
  return { is, asker: true, holder: holder ? { id: holder, name: note?.by.name || task.assigneeLabel || name(holder) || "A teammate" } : { id: "", name: "" }, giver: { id: asker, name: answer?.by.name || name(asker) || "A teammate" },
    note: note?.id ?? "", what: note?.what ?? "", at: is === "missing" || answer?.word !== "missing" ? since : since + 1, missing: is === "missing" ? answer?.missing ?? "" : "", ...(answer && is !== "waiting" ? { answer: answer.id } : {}) };
}
function givenLook(task: HandedTask, comments: readonly TaskComment[], done: boolean): Look | undefined {
  const holder = localUser(task.assignee);
  if (!holder) return undefined;
  // Who gave it now is the task's own word; an older portal does not say, and then the newest hand-over does.
  const over = task.assignedBy ? undefined : comments.map(handoverOf).filter((h) => h?.to === holder).sort((a, b) => (a?.at ?? 0) - (b?.at ?? 0)).at(-1);
  const giver = task.assignedBy ? localUser(task.assignedBy) : over?.by.id;
  if (!giver || giver === holder) return undefined;
  const round = finishedRound(comments, holder, giver);
  if (!round || (round.answer?.word === "missing" ? done : !done)) return undefined;
  const { note, answer } = round;
  const giverName = answer?.by.name || comments.find((c) => c.author.id === giver)?.author.name || "A teammate";
  return { is: answer?.word ?? "waiting", holder: { id: holder, name: note.by.name || task.assigneeLabel || "A teammate" }, giver: { id: giver, name: giverName },
    note: note.id, what: note.what, at: note.at, missing: answer?.missing ?? "", ...(answer ? { answer: answer.id } : {}) };
}

const UNDER_WAY = /^(?:doing|in progress|under way|started|working(?: on it)?|active)$/i;
const ELSEWHERE = /\b(?:review|verify|verification|qa|test(?:ing)?|approval|blocked|stuck|waiting|on hold)\b/i;
/** Where a task goes that is not finished yet: where work is under way, else the last step before Done that is not a check or a wait. */
export function backColumn(board: LookBoard): { id: string; name: string } | undefined {
  const open = board.columns.filter((c) => c.id !== board.doneColumn);
  return open.find((c) => UNDER_WAY.test(c.name.trim())) ?? open.filter((c) => !ELSEWHERE.test(c.name)).at(-1) ?? open.at(-1);
}

export interface LookPorts<T extends LookTask> extends CommentPorts {
  /** The task and its comments, read now. */
  read(): Promise<{ task: T; comments: TaskComment[] }>;
  /** The board it is on, as it is now. */
  board(): Promise<LookBoard>;
  /** Moves it, only while its column and its holder are still those of `task`. */
  move(task: T, column: string): Promise<LookTask>;
}
export interface LookInput<T extends LookTask> {
  ports: LookPorts<T>; meId: string;
  /** Who asked for the task with a request form. */
  asker?: string | undefined;
  /** What the reader answers, as it was on their screen. */
  seen: Pick<Look, "holder" | "note">;
  /** Gets the task as it was read, or as it is after the move. */
  onRead?(task: T, comments: TaskComment[], done: boolean): void;
  onMoved?(task: LookTask): void;
}
interface Now<T> { task: T; comments: TaskComment[]; board: LookBoard; done: boolean }
async function readNow<T extends LookTask>(o: LookInput<T>): Promise<Now<T>> {
  const [{ task, comments }, board] = await Promise.all([o.ports.read(), o.ports.board()]);
  if (!task.column) throw new Error("Mini could not tell where this task is on its board.");
  const now = { task, comments, board, done: task.column === board.doneColumn };
  o.onRead?.(task, comments, now.done);
  return now;
}

/** Why there is nothing to answer any more, or undefined while the note still waits for this person. */
function changed<T extends LookTask>({ task, comments, done }: Now<T>, o: LookInput<T>, after?: "good"): string | undefined {
  const holder = localUser(task.assignee) ?? "", { seen } = o;
  if (holder !== seen.holder.id) return `${holder === o.meId ? "You have" : !task.assignee && !task.assigneeLabel ? "Nobody has" : `${task.assigneeLabel || "Somebody else"} has`} this task now, so nothing was sent.`;
  const look = lookAt(task, comments, done, { me: o.meId, asker: o.asker });
  if (look?.asker && look.giver.id !== o.meId) return `${look.giver.name}, who asked for this, has answered already, so nothing was sent.`;
  if (look && look.giver.id !== o.meId) return "Somebody else gave this task out since, so nothing was sent.";
  // Whoever asked can still say that it is not quite it, after a press that was one too soon.
  if (look?.is === "good" && look.asker && after === "good") return undefined;
  if (look?.is === "good") return look.asker ? "You already said that this is it." : "You already said that it looks good.";
  if (look?.is === "missing") return "You already said what is missing.";
  if (!done) return "This task was opened again since, so nothing was sent.";
  if (!look) return "This task changed since, so nothing was sent.";
  if (look.note !== seen.note) return `${seen.holder.name || "Somebody"} wrote something new about it. Read it, then answer.`;
  return undefined;
}

/** Tries at moving a task whose end is not known, by answer: the column it was to go to. */
const trying = new Map<string, string>();
/** What each answer is about, for a task that is drawn again while its answer is on the way or half told. */
const about = new Map<string, LookInput<LookTask>["seen"]>();
export const lookSeen = (key: string): LookInput<LookTask>["seen"] | undefined => about.get(key);
const why = (o: { ports: CommentPorts }, e: unknown) => (o.ports.reason ?? reasonOf)(e);

/** "Looks good", once. The task is read again first: when it moved on, nobody is told. */
export async function sayLooksGood<T extends LookTask>(key: string, o: LookInput<T>): Promise<void> {
  if (answerAt(key).decided || !begin(key)) return;
  about.set(key, o.seen);
  let now: Now<T>;
  try { now = await readNow(o); } catch (e) { setAnswer(key, { phase: "idle", notice: `Nothing was sent. ${why(o, e)}` }); return; }
  const over = changed(now, o);
  if (over) { setAnswer(key, { phase: "idle", notice: over }); return; }
  setAnswer(key, { phase: "idle" });
  await sendAnswer(key, o.ports, o.meId, { body: askerGoodBody(o.seen.holder.id), known: now.comments.map((c) => c.id) });
}

/** "Not finished yet", with the words in the open box: the task goes back, then its holder is told. */
export async function sayNotYet<T extends LookTask>(key: string, o: LookInput<T>): Promise<void> {
  const words = answerAt(key).text.trim(), name = o.seen.holder.name, untold = name ? `${name} was not told` : "your words were not sent";
  if (!words || !begin(key)) return;
  about.set(key, o.seen);
  const stop = (notice: string) => setAnswer(key, { phase: "idle", notice });
  const lost = `Mini could not confirm that the task went back, so ${untold}. Try again: nothing is done twice.`;
  let now: Now<T>;
  try { now = await readNow(o); } catch (e) { stop(`${answerAt(key).decided || trying.has(key) ? `${untold.replace(/^y/, "Y")}.` : "Nothing was changed."} ${why(o, e)}`); return; }
  const mine = () => (localUser(now.task.assignee) ?? "") === o.seen.holder.id;
  if (answerAt(key).decided) {
    // The task went back before and only the words are left. They are for whoever finished it, and only while it is open.
    if (!mine() || now.done) { stop(!mine() ? `Somebody else has this task now, so ${untold}.` : `This task is in Done again, so ${untold}.`); return; }
  } else if (!(mine() && now.task.column === trying.get(key))) {
    const over = changed(now, o, "good"), to = backColumn(now.board);
    if (over || !to) { trying.delete(key); stop(over ?? "This board has no other column to move the task to, so nothing was sent."); return; }
    trying.set(key, to.id);
    try {
      const moved = await o.ports.move(now.task, to.id);
      if (moved.id !== now.task.id || moved.column !== to.id) throw new Error("not confirmed");
      o.onMoved?.(moved);
    } catch (e) {
      const maybe = unclear(e);
      if (!maybe) trying.delete(key);
      const conflict = (e as { status?: unknown } | null)?.status === 409;
      if (!maybe && !conflict) { stop(`The task was not moved, and ${untold}. ${why(o, e)}`); return; }
      try { now = await readNow(o); } catch { stop(maybe ? lost : "This task changed a moment ago, so nothing was sent. Try again."); return; }
      if (!maybe) { stop(changed(now, o, "good") ?? "This task changed a moment ago, so nothing was sent. Try again."); return; }
      // No answer came, so the task itself says whether it went.
      if (now.done && mine()) { stop(lost); return; }
      if (!mine() || now.task.column !== to.id) { trying.delete(key); stop(changed(now, o, "good") ?? lost); return; }
      o.onMoved?.(now.task);
    }
  }
  trying.delete(key);
  setAnswer(key, { phase: "idle", decided: "rejected" });
  await sendAnswer(key, o.ports, o.meId, { body: askerNotYetBody(o.seen.holder.id, words), known: now.comments.map((c) => c.id) });
}

/** The words are left out, or the box is cleared for another round. */
export function dropLook(key: string): void { trying.delete(key); about.delete(key); forget(key); }
/** Said after an answer: who knows what now. */
export const toldWords = (decided: unknown, name: string, asker?: boolean): string => !name ? "Your answer is on the task" : decided ? `Told ${name} what is missing` : `Told ${name} that ${asker ? "this is it" : "it looks good"}`;
