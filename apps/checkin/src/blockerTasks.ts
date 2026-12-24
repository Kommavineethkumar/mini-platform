// "Make a task" on the blockers of the person's own latest check-in: what the Board is given, how one line is told from another, and
// what Mini's answer to a press means. Pure: BlockerLines.tsx draws and asks.
//
// A line becomes a task once. Three things hold that: the task Check-ins keeps for the line (its id and a fingerprint of the words,
// never the words), a task on the board that already has the line as its title, and the retry key Mini keeps a receipt under.
import { parseCheckin, sameWords, writtenParts, type Entry } from "./checkinBody";
import { scopeKey, type Context } from "./core";

export const MAKE_ACTION = "teamboard.task.create.v1", REMOVE_ACTION = "teamboard.task.delete.v1";
const TITLE_MAX = 200, NOTES_MAX = 2000, KEPT_MAX = 200;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The blockers as they were written, each thing with the lines under it; `entry` is what a task can be made of (a stray line has none). `most`: only the first so many lines. */
export function blockerRows(body: string, most = Infinity): { entry?: Entry; lines: string[] }[] {
  const written = (writtenParts(body)?.blockers ?? []).filter(l => l.trim()).slice(0, most), left = [...(parseCheckin(body)?.blockers ?? [])], rows: { entry?: Entry; lines: string[] }[] = [];
  for (const raw of written) {
    const text = raw.trimEnd(), last = rows.at(-1);
    const next = left[0];
    if (next && next.lines[0] === text.trim() && (!/^\s/.test(text) || !last)) { left.shift(); rows.push({ entry: next, lines: [text] }); }
    else if (/^\s/.test(text) && last) last.lines.push(text);
    else rows.push({ lines: [text] });
  }
  return rows;
}

/** 53 bits of the words, so what is kept says nothing about them. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** One blocker, by its words: a bullet, case or a full stop makes no difference. */
export const lineKey = (text: string): string => fingerprint(sameWords(text));
/** The key Mini keeps a receipt under. `attempt` rises only after one that is known to have ended without a task on the board. */
export const retryKey = (c: Context, line: string, attempt: number): string => `checkin.blocker:${fingerprint(scopeKey(c))}:${line}:${attempt}`;

/** What the Board is given: the line as the title, and what was written under it (or a line too long for a title) as notes. */
export function taskInput(entry: Pick<Entry, "text" | "more">): { title: string; notes?: string } {
  const text = entry.text.replace(/\s+/g, " ").trim(), long = text.length > TITLE_MAX;
  const title = long ? `${text.slice(0, TITLE_MAX - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : text;
  const notes = [...(long ? [text] : []), ...entry.more].join("\n").slice(0, NOTES_MAX);
  return { title, ...(notes ? { notes } : {}) };
}

/** Which board a task goes on and who sees it, said before the press. */
export function boardWords(c: { personal: boolean; project: boolean; name?: string }): string {
  if (c.personal) return "A task goes on your own board on this device. Only you see it.";
  const place = c.project ? "project" : "workspace";
  return `A task goes on ${c.name ? `the “${c.name}” board` : `this ${place}’s board`}, where everyone in the ${place} can see it.`;
}

/** The task kept for a line; `n` is the attempt that made it, or the last one that is over. No `task`: it was taken back. */
export interface Kept { n: number; task?: string; at: number }
export function readKept(v: unknown): Record<string, Kept> {
  return Object.fromEntries(Object.entries(rec(v) ?? {}).flatMap(([line, x]): [string, Kept][] => {
    const k = rec(x);
    if (!k || typeof k.n !== "number" || !Number.isInteger(k.n) || k.n < 0) return [];
    return [[line, { n: k.n, at: typeof k.at === "number" ? k.at : 0, ...(typeof k.task === "string" && k.task ? { task: k.task } : {}) }]];
  }));
}
/** The kept tasks with one more, the oldest going first once there are too many. */
export const withKept = (all: Record<string, Kept>, line: string, kept: Kept): Record<string, Kept> =>
  Object.fromEntries(Object.entries({ ...all, [line]: kept }).sort(([, a], [, b]) => b.at - a.at).slice(0, KEPT_MAX));

export interface BoardTask { id: string; title: string; updatedAt?: number }
/** The task that has the line as its title, when the board holds one already. */
export const taskNamed = (tasks: readonly BoardTask[], entry: Pick<Entry, "text" | "more">): BoardTask | undefined => {
  const words = sameWords(taskInput(entry).title);
  return tasks.find(t => sameWords(t.title) === words);
};

export type Made =
  | { is: "made"; task?: BoardTask }
  /** That attempt had ended with nothing made, so the next key may be used. */
  | { is: "again" }
  /** A rule of the person's asks first: wait for the answer to this request. */
  | { is: "ask"; request: string }
  /** Nobody can say whether it was made. `over`: that attempt has ended, so a later press may use the next key. */
  | { is: "unsure"; over?: true }
  | { is: "refused"; message: string };

/** Failures after which the Board may still have done it: only the answer was lost. */
const LOST = new Set(["timeout", "upstream_error", "network_error"]);

/** What Mini's answer to one attempt means (`actions.invoke/invoke`, CONTRACT § 4 "Retry key"). */
export function readMade(answer: unknown): Made {
  const o = rec(answer) ?? {}, error = rec(o.error), detail = rec(error?.detail);
  if (o.status === "ok") {
    const t = rec(rec(o.output)?.task);
    return { is: "made", ...(typeof t?.id === "string" && t.id ? { task: { id: t.id, title: String(t.title ?? ""), ...(typeof t.updatedAt === "number" ? { updatedAt: t.updatedAt } : {}) } } : {}) };
  }
  if (o.status === "pending" && typeof o.request === "string") return { is: "ask", request: o.request };
  if (detail?.reason === "already_ran") return detail.outcome === "ok" ? { is: "made" } : LOST.has(String(detail.errorCode)) ? { is: "unsure", over: true } : { is: "again" };
  if (detail?.reason === "in_progress" || detail?.reason === "outcome_unknown" || detail?.reason === "idempotency_key_reused") return { is: "unsure" };
  return readFailure(error);
}
/** What a call that threw means. */
export function readFailure(e: unknown): Made {
  const o = (e && typeof e === "object" ? e : {}) as { code?: unknown; message?: unknown };
  if (LOST.has(String(o.code))) return { is: "unsure" };
  return { is: "refused", message: typeof o.message === "string" && o.message ? o.message : "Mini did not say why." };
}
