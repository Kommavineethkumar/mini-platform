// What a person typed into an answer, and how far it got, kept apart from the row that shows it: a row that is folded away, moved
// or left while its answer is on the way comes back with the same words and the same state, and never sends a second time.
// In memory only, for one person of one organisation at a time. Portal's "Needs you" and the bell each keep their own.
import { useEffect, useState } from "preact/hooks";
import { handed, lookFor, reasonOf, sendComment, type Attempt, type CommentPorts, type Handed, type HandedTask, type TaskRead } from "./answer";
import { takeBody } from "./handover";

/** `queued`: a message that waits for the connection. `unclear`: nobody knows yet whether it arrived. */
export type Phase = "idle" | "sending" | "queued" | "unclear" | "done";
export interface Answer {
  /** Which box is open under the row; "" is none. */
  open: string;
  text: string;
  phase: Phase;
  /** What went wrong, or what to know before trying again. */
  notice: string;
  /** A try whose end is not known, or that was not found on the task. */
  attempt?: Attempt | undefined;
  /** Portal: a recorded decision whose reason is still to be told. */
  decided?: "approved" | "rejected" | undefined;
  /** The due date is changed already (going.ts); these words, which say so, are still to be told. */
  moved?: string | undefined;
  /** When the answer was recorded, on the Portal's clock. */
  doneAt: number;
  /** Done a moment ago: its row stays where it is and says so. */
  fresh: boolean;
}
const NEW: Answer = { open: "", text: "", phase: "idle", notice: "", moved: undefined, doneAt: 0, fresh: false };
/** How long a row keeps its place after it was answered. */
export const MOMENT_MS = 2500;

const answers = new Map<string, Answer>();
const watching = new Map<string, Set<() => void>>();
const tell = (key: string) => { for (const f of [...(watching.get(key) ?? [])]) f(); };

export const answerAt = (key: string): Answer => answers.get(key) ?? NEW;
export function setAnswer(key: string, change: Partial<Answer>): void {
  answers.set(key, { ...answerAt(key), ...change });
  tell(key);
}
/** Takes the one turn to send. False while another press is on its way or already done. */
export function begin(key: string): boolean {
  const { phase } = answerAt(key);
  if (phase !== "idle" && phase !== "unclear") return false;
  setAnswer(key, { phase: "sending", notice: "" });
  return true;
}
export function finish(key: string, doneAt: number): void {
  setAnswer(key, { ...NEW, decided: answerAt(key).decided, phase: "done", doneAt, fresh: true });
  const done = answerAt(key);
  setTimeout(() => { if (answerAt(key) === done) setAnswer(key, { fresh: false }); }, MOMENT_MS);
}
export function forget(key: string): void { answers.delete(key); tell(key); }
/** Test hook. */
export function forgetAnswers(): void { for (const key of [...answers.keys()]) forget(key); }

/** An answer, followed live. `since`: when the row asked; an answer from before that belongs to an earlier round. */
export function useAnswer(key: string, since = 0): Answer {
  const [, draw] = useState(0);
  useEffect(() => {
    const f = () => draw(n => n + 1), set = watching.get(key) ?? new Set();
    set.add(f);
    watching.set(key, set);
    f();
    return () => { set.delete(f); if (!set.size) watching.delete(key); };
  }, [key]);
  const now = answerAt(key);
  const old = now.phase === "done" && now.doneAt < since;
  useEffect(() => { if (old) forget(key); }, [key, old]);
  return old ? NEW : now;
}

/**
 * Sends the comment an open box holds, once. Pressed twice it goes once; when the answer is lost the task is read again, and only
 * then may the person send again. What they typed stays until the comment is known to be there.
 */
export async function sendAnswer(key: string, ports: CommentPorts, meId: string, next: Attempt): Promise<void> {
  const earlier = answerAt(key).attempt;
  if (!begin(key)) return;
  const r = await sendComment(ports, meId, next, earlier);
  const other = !!r.earlier && earlier?.body !== next.body;
  if (r.kind === "sent" && !other) finish(key, r.at);
  else if (r.kind === "sent") setAnswer(key, { phase: "idle", attempt: undefined, notice: "The one you sent before did arrive after all. Send this one as well?" });
  else if (r.kind === "unclear") setAnswer(key, { phase: "unclear", attempt: r.earlier ? earlier : next, notice: UNCLEAR });
  else if (r.kind === "absent") setAnswer(key, { phase: "idle", attempt: next, notice: ABSENT });
  else setAnswer(key, { phase: "idle", attempt: earlier, notice: `Not sent. ${r.reason}` });
}
const UNCLEAR = "Mini could not confirm that this arrived. Check before you send it again.";
const ABSENT = "This did not arrive. You can send it again.";

/** Looks for a comment whose end is not known. Sends nothing. */
export async function checkAnswer(key: string, ports: Pick<CommentPorts, "comments">, meId: string): Promise<void> {
  const { attempt } = answerAt(key);
  if (!attempt || !begin(key)) return;
  const r = await lookFor(ports, meId, attempt);
  if (r.kind === "sent") finish(key, r.at);
  else setAnswer(key, r.kind === "absent" ? { phase: "idle", notice: ABSENT } : { phase: "unclear", notice: UNCLEAR });
}

/**
 * Says "I have this" to whoever gave the task, once. The task is read again first, since it may have moved on after it was drawn:
 * then nobody is told, and `seen` gets how it is now.
 */
export async function takeTask<T extends HandedTask>(key: string, o: {
  read(): Promise<TaskRead<T>>; ports: CommentPorts; seen(now: Handed, read: TaskRead<T>): void;
  meId: string; sender: string; givenAt: number; done?: boolean;
}): Promise<void> {
  if (!begin(key)) return;
  let fresh: TaskRead<T>;
  try { fresh = await o.read(); } catch (e) {
    setAnswer(key, { phase: "idle", notice: `Nothing was sent. ${(o.ports.reason ?? reasonOf)(e)}` });
    return;
  }
  const now = handed(fresh, o);
  o.seen(now, fresh);
  // A try whose answer was lost earlier is there after all.
  if (now.kind === "yours" && now.taken && answerAt(key).attempt) { finish(key, o.givenAt); return; }
  setAnswer(key, { phase: "idle" });
  if (now.kind !== "yours" || now.taken || !now.giver) return;
  await sendAnswer(key, o.ports, o.meId, { body: takeBody(now.giver.id), parentId: now.note, known: now.known });
}
