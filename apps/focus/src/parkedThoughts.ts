// Park a thought (Labs, Focus's own `labsParkThought` setting, off by default). A line written during a block is put aside and
// waits until the block is over, when it can become a task or a note, be copied, or be cleared. Pure: useParked.ts keeps the
// list and ParkThought.tsx draws it. A note that a teammate left (focusNotes.ts) can be kept in the same list, with who it is from,
// and is there with the lab off too.
import { cleanName } from "./inFocus";

/** The `storage.kv` key, one list per workspace on this device. */
export const PARKED_KEY = "focus.parked";
/** The most lines kept, and the most characters in one. */
export const PARKED_MAX = 50, THOUGHT_MAX = 300;
const FROM_MAX = 200;

export interface Thought { id: string; text: string; at: number; /** Who left it, when it came as a note. */ from?: string }

/** A line as it is kept: one line, no spaces round it, at most `THOUGHT_MAX` characters and never half a character. */
export function cleanThought(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= THOUGHT_MAX) return line;
  const cut = line.slice(0, THOUGHT_MAX);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** A note from a teammate as a thought. The same words of it are the same thought, however often they are kept. */
export const thoughtOf = (n: { id: string; seq: number; text: string; who: string }, now: number): Thought => ({ id: `note-${n.id.slice(n.id.lastIndexOf(":") + 1)}-${n.seq}`, text: cleanThought(n.text), at: now, from: n.who });

/** The rows of a stored list that are not a thought here. They stay with the rest when the list is changed. */
export const notThoughts = (rows: readonly unknown[]): unknown[] => rows.filter((x) => { const o = x as Partial<Thought> | null; return !(typeof o?.id === "string" && o.id && typeof o.text === "string" && cleanThought(o.text)); });

/** What was stored, oldest first, without anything that is not a thought. */
export function parseParked(v: unknown): Thought[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v.flatMap((x): Thought[] => {
    const o = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
    const text = typeof o.text === "string" ? cleanThought(o.text) : "";
    if (typeof o.id !== "string" || !o.id || seen.has(o.id) || !text) return [];
    seen.add(o.id);
    const from = typeof o.from === "string" ? cleanName(o.from.slice(0, FROM_MAX)) : "";
    return [{ id: o.id, text, at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : 0, ...(from ? { from } : {}) }];
  }).slice(-PARKED_MAX);
}

/** The list with one more thought in its place by time, or null when it is full. One already there changes nothing. */
export function withThought(list: Thought[], t: Thought): Thought[] | null {
  if (list.some((x) => x.id === t.id)) return list;
  if (list.length >= PARKED_MAX) return null;
  return [...list, t].sort((a, b) => a.at - b.at);
}

export const withoutThought = (list: Thought[], id: string): Thought[] => (list.some((x) => x.id === id) ? list.filter((x) => x.id !== id) : list);

// ------------------------------------------------------------------ making something of a thought

export type Make = "task" | "note";
export const MAKE_ACTION: Record<Make, string> = { task: "teamboard.task.create.v1", note: "notes.create.v1" };
const TASK_TITLE_MAX = 200;

/** What the other app's own action is given. A task is assigned to the person; one longer than a title keeps its whole text as notes. */
export function makeInput(make: Make, text: string, workspace: string): Record<string, unknown> {
  if (make === "note") return { text, expectedWorkspace: workspace };
  if (text.length <= TASK_TITLE_MAX) return { title: text, assignee: "me" };
  const cut = cleanThought(text.slice(0, TASK_TITLE_MAX - 1)).replace(/[\uD800-\uDBFF]$/, "");
  return { title: `${cut}…`, notes: text, assignee: "me" };
}

/** The key Mini keeps a receipt under, so the same thought is never made twice. `attempt` rises only after one that failed. */
export const makeKey = (make: Make, id: string, attempt: number): string => `focus.parked:${id}:${make}:${attempt}`;

export type Made =
  | { is: "made" }
  /** The earlier attempt under this key failed: nothing was made, so the next key may be tried. */
  | { is: "again" }
  /** A person's rule asks first: wait for the answer to this request. */
  | { is: "ask"; request: string }
  /** Mini cannot say whether an earlier attempt made it, so nothing more is sent. `over`: that attempt has ended, so only
   *  the person can say, by looking, whether to send a new one. */
  | { is: "unsure"; over?: true }
  | { is: "refused"; message: string };

/** What Mini's answer to one attempt means (`actions.invoke/invoke`, CONTRACT § 4 "Retry key"). */
export function readMade(answer: unknown): Made {
  const o = typeof answer === "object" && answer !== null ? (answer as Record<string, unknown>) : {};
  if (o.status === "ok") return { is: "made" };
  if (o.status === "pending" && typeof o.request === "string") return { is: "ask", request: o.request };
  const error = typeof o.error === "object" && o.error !== null ? (o.error as Record<string, unknown>) : {};
  const detail = typeof error.detail === "object" && error.detail !== null ? (error.detail as Record<string, unknown>) : {};
  if (detail.reason === "already_ran") return detail.outcome === "ok" ? { is: "made" } : UNSURE.has(String(detail.errorCode)) ? { is: "unsure", over: true } : { is: "again" };
  if (detail.reason === "in_progress" || detail.reason === "outcome_unknown" || detail.reason === "idempotency_key_reused") return { is: "unsure" };
  return readFailure(o.error);
}

/** Failures after which the other app may still have done it: the answer was lost on the way back. */
const UNSURE = new Set(["timeout", "upstream_error", "network_error"]);

/** What a call that threw means. */
export function readFailure(e: unknown): Made {
  const o = typeof e === "object" && e !== null ? (e as { code?: unknown; message?: unknown }) : {};
  if (UNSURE.has(String(o.code))) return { is: "unsure" };
  return { is: "refused", message: typeof o.message === "string" && o.message ? o.message : "Mini did not say why." };
}
