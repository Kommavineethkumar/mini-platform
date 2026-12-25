// Round two hundred and fifty-six (TRUST-SPEC.md 5.9 and 6.11): from the approval card to the line it made. A yes for this
// task or Allow for a while… on the review dialog leaves a line in the Trust ledger, and the toast after it said only
// "Allowed for a while. You can take it back in Settings." (or "Allowed."), with no way there: a person who wanted to see what
// they had just allowed, or to take it back, had to find Settings › Agent and access and then the line among the others.
// While What it can touch is on, that toast now has Open the Trust ledger. Nothing is read until it is pressed; the press reads
// the ledger once (the same `GET /api/v1/trust` the ledger makes) to find the line the yes made, by the request it was made
// from (`createdFrom.requestId`, which every line the host makes from a request carries, a grant line since round 259), and
// opens it as a step's mark or a refusal does: in the ledger's sheet over the pane whose app it reaches, else Settings › Trust
// at that line. When the line cannot be found (an older host, a failed read, a task yes that already ended) it opens the whole
// ledger, never a line said to be gone. It only opens: nothing is struck, restored, granted or widened, and with the switch
// off the toast is as before.
// Round two hundred and sixty-five: the Requests page's own decisions do the same (pages/requests/index.tsx): its toast after a
// lasting yes, and a decided request's card, offer this one button by the rules above (`madeLine`).
import type { ApprovalRequest, Decision, TrustLine } from "@mini/types";
import { api } from "../api/client";
import { labTouch } from "../state/labs";
import { openCore } from "../state/store";
import { PANE_TRUST_BUTTON, WHOLE_LEDGER_PARAMS } from "../pages/settings/trustForApp";
import { openLedgerLinkOr } from "./PaneTouch";

/** The decisions that leave a line in the ledger: a yes for this task (bound or not) and Allow for a while…. */
const LASTING: readonly Decision[] = ["allow_task", "allow_task_site", "allow_task_where", "allow_always"];

/** Whether a decision leaves a line in the ledger (Allow once and Don't allow leave none a person can strike). */
export const leavesLine = (d: Decision): boolean => LASTING.includes(d);

/** Whether a decided request was allowed with a decision that leaves a line (round 265: the Requests page's decided card). */
export const madeLine = (r: Pick<ApprovalRequest, "status" | "decision">): boolean => r.status === "allowed" && !!r.decision && leavesLine(r.decision);

/**
 * The line a yes on request `requestId` made: an allow line whose `createdFrom.requestId` names it, a live one before a struck
 * one. A vouch record names its request too, but it is a record of one send, never a yes, so it is never the one opened.
 */
export function lineMadeFrom(lines: readonly TrustLine[], requestId: string): TrustLine | undefined {
  if (!requestId) return undefined;
  const made = lines.filter((l) => l.createdFrom?.requestId === requestId && l.source !== "vouch" && l.decision === "allow");
  return made.find((l) => l.status !== "revoked") ?? made[0];
}

/** Where the press goes: that line in the ledger, or the whole ledger when the line was not found. */
export function decidedLedgerParams(line: TrustLine | undefined): Record<string, unknown> {
  return line ? { section: "agent", row: "trust", line: line.id } : { ...WHOLE_LEDGER_PARAMS };
}

export interface DecidedLedgerDeps {
  read: () => Promise<{ lines: TrustLine[] } | null>;
  open: (params: Record<string, unknown>, lines: readonly TrustLine[] | undefined) => void;
}

const DEPS: DecidedLedgerDeps = {
  read: () => api.trust(),
  open: (params, lines) => openLedgerLinkOr(params, () => openCore("settings", "agent", params), lines),
};

/** The press: read the ledger once, find the line the yes made and open it (or the whole ledger). */
export async function openLineMadeFrom(requestId: string, deps: DecidedLedgerDeps = DEPS): Promise<void> {
  let lines: TrustLine[] | undefined;
  try { lines = (await deps.read())?.lines; } catch { lines = undefined; }
  const line = lines ? lineMadeFrom(lines, requestId) : undefined;
  deps.open(decidedLedgerParams(line), line ? lines : undefined);
}

/**
 * The toast's button after a decision on the review dialog, or undefined (the switch off, or a decision that leaves no line).
 * Reads the switch only when called, so loading this module reads nothing.
 */
export function decidedLedgerAction(requestId: string, d: Decision, deps: DecidedLedgerDeps = DEPS): { action: string; onAction: () => void } | undefined {
  if (!labTouch.peek() || !leavesLine(d)) return undefined;
  return { action: PANE_TRUST_BUTTON, onAction: () => { void openLineMadeFrom(requestId, deps); } };
}
