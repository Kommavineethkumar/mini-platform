// What a pane of Notes was opened with and has dealt with already. Mini keeps a pane's params with its layout and hands them over
// again each time the pane starts: after a restart, a reload, or when a closed one is brought back. So a capture that was saved
// came back filled in, and "a new note" made another. What is remembered is the pane, a digest of what it was handed and how that
// ended, on this device: none of its words.
import { mini } from "@mini/sdk";

const KEY = "panes:over", MOST = 40;

export type Ended =
  /** A capture that is in Notes: the note it is in, and whether Notes can open it from here. */
  | { was: "saved"; note: string; added: boolean; opens: boolean }
  /** A capture the person did not keep. */
  | { was: "cancelled" }
  /** Something that is done once: a new note, a question put in its box, a title opened for typing. */
  | { was: "done" };

type Row = [pane: string, digest: string, ended: Ended];
const pane = (): string => mini.view?.instance ?? "";

/** Two numbers from the words (cyrb53): enough to tell one hand-off of a pane from the next, and not the words. */
export function digestOf(value: unknown): string {
  const s = JSON.stringify(value) ?? "";
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${s.length.toString(36)}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

const endedOf = (v: unknown): Ended | null => {
  const e = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  if (e.was === "saved") return typeof e.note === "string" && e.note ? { was: "saved", note: e.note, added: e.added === true, opens: e.opens === true } : null;
  return e.was === "cancelled" || e.was === "done" ? { was: e.was } : null;
};
const rowsOf = (raw: unknown): Row[] => (Array.isArray(raw) ? raw : []).flatMap((r): Row[] => {
  const ended = Array.isArray(r) ? endedOf(r[2]) : null;
  return ended && typeof r[0] === "string" && typeof r[1] === "string" ? [[r[0], r[1], ended]] : [];
});

/** How this pane ended the thing with this digest, or null: it has not, or that cannot be known. */
export async function endedHere(digest: string): Promise<Ended | null> {
  try { return pane() ? rowsOf(await mini.kv.get(KEY)).find(([p, d]) => p === pane() && d === digest)?.[2] ?? null : null; } catch { return null; }
}

// One after another, so two that end together are both kept.
let line: Promise<unknown> = Promise.resolve();
/** Remember how it ended, or (null) that it is open again. A pane keeps the last thing it was handed. */
export function setEnded(digest: string, ended: Ended | null): Promise<void> {
  const me = pane();
  if (!me) return Promise.resolve();
  const next = line.then(async () => {
    const others = rowsOf(await mini.kv.get(KEY)).filter(([p]) => p !== me);
    await mini.kv.set(KEY, ended ? [[me, digest, ended], ...others].slice(0, MOST) : others);
  }).catch(() => { /* it is offered once more after a restart */ });
  line = next;
  return next;
}

/** What the main view does once and does not say again where the view stands. */
const ONCE = ["fresh", "ask", "rename", "rewindLook", "made"] as const;

/**
 * The params of the main view with what is done once taken out, when this pane did it before. `opening`: they are what the pane was
 * opened with, which may be the old ones handed over again; later ones are always a new press.
 */
export async function onceOnly(params: unknown, opening: boolean): Promise<unknown> {
  if (typeof params !== "object" || params === null || !ONCE.some((k) => k in params)) return params;
  const digest = digestOf(params);
  if (opening && await endedHere(digest)) return Object.fromEntries(Object.entries(params).filter(([k]) => !(ONCE as readonly string[]).includes(k)));
  void setEnded(digest, { was: "done" });
  return params;
}
/** Whether `onceOnly` has anything to look up, so a plain opening does not wait for storage. */
export const doneOnce = (params: unknown): boolean => typeof params === "object" && params !== null && ONCE.some((k) => k in params);
