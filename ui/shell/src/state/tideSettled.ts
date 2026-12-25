// The settled line on the island (Tide, command.html#tide; LABS-BUILT rounds thirty-nine and forty-eight, "Not built: the
// answered-elsewhere line on the island"). A request this window was showing as waiting can be answered on the paired
// phone, its lock screen or by an admin of the organization (state/requestAnswered.ts), or lapse with no answer
// (state/requestLapsed.ts). Each leaves one notice, but only in one window (state/tideOneWindow.ts), and Quiet hour or
// Focus can hold it; until now its row in the island's card simply went. With Tide on, the row's place keeps one quiet
// line for a while instead ("You allowed a request from Release bot on your phone: git push to harbour/api."), in every
// window that was showing it, so opening the island says what became of it.
//
// It only shows. The request is already settled by the host: nothing here answers, hides, snoozes, asks again or undoes
// anything. The line's one button opens the request on the Requests page; its close only forgets the line.
//
// A reload keeps them (round sixty-six, "Not built: lines that survive a reload"): this window's own session storage holds
// only which requests, where each was settled and when (`SETTLED_STORE_KEY`), never the words, and the lines are written
// again from the host's own record of each request after the reload (state/tideSettledKeep.ts). Turning Tide off forgets
// them there too; closing the window ends its session storage.
import { signal } from "@preact/signals";
import type { ApprovalRequest } from "@mini/types";
import type { AnsweredWhere } from "./requestAnswered";

/** How a request was settled away from this window. */
export type SettledHow = AnsweredWhere | "lapsed";

export interface SettledLine {
  /** The request's id. */
  id: string;
  /** The notice's own words. */
  text: string;
  /** The same line with nothing from the request, for while someone else may be looking. */
  short: string;
  icon: "check" | "x" | "clock";
  how: SettledHow;
  /** When this window learned of it (ms). */
  at: number;
}

/** How long a line stays on the island. */
export const SETTLED_KEEP_MS = 15 * 60_000;
/** The most lines kept; the newest stay. */
export const SETTLED_MAX = 3;

export const settledLines = signal<readonly SettledLine[]>([]);

/** Where this window keeps which lines it shows, across a reload: `{ id, how, at }` each, never the words. */
export const SETTLED_STORE_KEY = "mini.tide.settled";

/** What a reload keeps of a line. */
export type KeptSettled = Pick<SettledLine, "id" | "how" | "at">;

const HOWS: readonly SettledHow[] = ["phone", "lock", "org", "lapsed"];

function session(): Storage | undefined {
  try { return typeof sessionStorage === "undefined" ? undefined : sessionStorage; } catch { return undefined; }
}

/** Write which lines this window shows to its session storage (or remove the key when none). */
function keep(lines: readonly SettledLine[]): void {
  const s = session();
  if (!s) return;
  try {
    if (lines.length) s.setItem(SETTLED_STORE_KEY, JSON.stringify(lines.map((l) => ({ id: l.id, how: l.how, at: l.at }))));
    else s.removeItem(SETTLED_STORE_KEY);
  } catch { /* the lines last until a reload */ }
}

/** Read what was kept, as written by `keep`: well-formed entries still within `SETTLED_KEEP_MS` at `now` and not from the
 *  future, one per request, newest first, at most `SETTLED_MAX`. Anything else reads as nothing. */
export function keptSettledOf(raw: string | null, now: number): KeptSettled[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(v)) return [];
  const out: KeptSettled[] = [];
  for (const e of v) {
    if (!e || typeof e !== "object") continue;
    const { id, how, at } = e as Record<string, unknown>;
    if (typeof id !== "string" || !id || id.length > 200 || typeof at !== "number" || !Number.isFinite(at)) continue;
    if (!HOWS.includes(how as SettledHow) || at > now + 60_000 || now - at >= SETTLED_KEEP_MS) continue;
    if (out.some((k) => k.id === id)) continue;
    out.push({ id, how: how as SettledHow, at });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, SETTLED_MAX);
}

/** What this window kept before its reload. */
export function keptSettled(now = Date.now()): KeptSettled[] {
  const s = session();
  if (!s) return [];
  try { return keptSettledOf(s.getItem(SETTLED_STORE_KEY), now); } catch { return []; }
}

/** Put lines rebuilt after a reload back, under any noted since (those are newer news about the same request). */
export function restoreSettledLines(lines: readonly SettledLine[]): void {
  const have = settledLines.peek();
  const add = lines.filter((l) => !have.some((h) => h.id === l.id));
  if (!add.length) return;
  const next = [...have, ...add].sort((a, b) => b.at - a.at).slice(0, SETTLED_MAX);
  settledLines.value = next;
  keep(next);
}

/** The line's words while someone else may be looking: where, never who asked, what for or what was decided. */
export function settledShort(how: SettledHow, kind: ApprovalRequest["kind"]): string {
  const thing = kind === "question" ? "A question" : "A request";
  switch (how) {
    case "phone": return `${thing} was answered on your phone.`;
    case "lock": return `${thing} was answered on your phone's lock screen.`;
    case "org": return `${thing} was answered by an admin of your organisation.`;
    default: return `${thing} expired with no answer.`;
  }
}

/** Keep a line for a request settled away from this window: one per request (a repeat replaces it), newest first. */
export function noteSettled(line: SettledLine): void {
  const rest = settledLines.peek().filter((l) => l.id !== line.id && line.at - l.at < SETTLED_KEEP_MS);
  settledLines.value = [line, ...rest].slice(0, SETTLED_MAX);
  keep(settledLines.peek());
}

/** The lines still worth showing at `now`, newest first. */
export function settledShown(lines: readonly SettledLine[], now: number): SettledLine[] {
  return lines.filter((l) => now - l.at < SETTLED_KEEP_MS);
}

/** The line's close: forget it here. The request is untouched. */
export function forgetSettled(id: string): void {
  const next = settledLines.peek().filter((l) => l.id !== id);
  if (next.length !== settledLines.peek().length) { settledLines.value = next; keep(next); }
}

/** Forget every line, here and in what a reload keeps (Tide turned off, and tests). */
export function clearSettled(): void {
  if (settledLines.peek().length) settledLines.value = [];
  keep([]);
}
