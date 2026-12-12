// The settled line on the island (Tide, command.html#tide; LABS-BUILT rounds thirty-nine and forty-eight, "Not built: the
// answered-elsewhere line on the island"). A request this window was showing as waiting can be answered on the paired
// phone, its lock screen or by an admin of the organization (state/requestAnswered.ts), or lapse with no answer
// (state/requestLapsed.ts). Each leaves one notice, but only in one window (state/tideOneWindow.ts), and Quiet hour or
// Focus can hold it; until now its row in the island's card simply went. With Tide on, the row's place keeps one quiet
// line for a while instead ("You allowed a request from Release bot on your phone: git push to harbour/api."), in every
// window that was showing it, so opening the island says what became of it.
//
// It only shows. The request is already settled by the host: nothing here answers, hides, snoozes, asks again or undoes
// anything. The line's one button opens the request on the Requests page; its close only forgets the line. Session only.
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

/** The line's words while someone else may be looking: where, never who asked, what for or what was decided. */
export function settledShort(how: SettledHow, kind: ApprovalRequest["kind"]): string {
  const thing = kind === "question" ? "A question" : "A request";
  switch (how) {
    case "phone": return `${thing} was answered on your phone.`;
    case "lock": return `${thing} was answered on your phone's lock screen.`;
    case "org": return `${thing} was answered by an admin of your organization.`;
    default: return `${thing} expired with no answer.`;
  }
}

/** Keep a line for a request settled away from this window: one per request (a repeat replaces it), newest first. */
export function noteSettled(line: SettledLine): void {
  const rest = settledLines.peek().filter((l) => l.id !== line.id && line.at - l.at < SETTLED_KEEP_MS);
  settledLines.value = [line, ...rest].slice(0, SETTLED_MAX);
}

/** The lines still worth showing at `now`, newest first. */
export function settledShown(lines: readonly SettledLine[], now: number): SettledLine[] {
  return lines.filter((l) => now - l.at < SETTLED_KEEP_MS);
}

/** The line's close: forget it here. The request is untouched. */
export function forgetSettled(id: string): void {
  const next = settledLines.peek().filter((l) => l.id !== id);
  if (next.length !== settledLines.peek().length) settledLines.value = next;
}

/** Forget every line (Tide turned off, and tests). */
export function clearSettled(): void { if (settledLines.peek().length) settledLines.value = []; }
