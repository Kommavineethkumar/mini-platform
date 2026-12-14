// Labs, Ask from where it asked, round seventy-two: a page's dialog on a tab the agent drives says which control the agent used
// (browse.html#ask-where, "The agent answers or hands over the same prompt in its own tabs"; LABS-BUILT.md: "a page's alert,
// confirm and sign-in dialogs are not anchored").
//
// A JavaScript dialog pauses the page, so neither the page script nor the engine's page layer can be asked what was pressed while
// it is open (CONTRACT § 3.1.1 `dialog_open`). On a tab the agent drives the Browser does not need to ask the page: the agent's own
// steps go through the Browser, which names each control from its own snapshot before acting (automation.ts `announce`). So a
// "Remove this item from your cart?" that comes up while, or right after, the agent used “Remove” is shown with "Asked right after
// the agent used “Remove”." The person who reads it pressed nothing themselves, so this is the one thing they could not know.
//
// It only tells. The dialog, its buttons, what the engine is told and what the agent may answer are unchanged. The name is the
// control's accessible name from the agent's snapshot of the page, which the page wrote, exactly as on the permission card.
// Pure rules here; the steps and the lines are kept in askDialog.ts, in this view's memory only.
import type { DialogKind } from "./prompts";

/** What the agent did on the page, as the dialog's line words it. `none` is a step that names no control (a scroll). */
export type StepKind = "used" | "typed" | "picked" | "pointed" | "pressed" | "none";

/** One agent step on one tab: what it did and to which control, from the Browser's own snapshot. */
export interface AgentStep { tabId: string; kind: StepKind; name: string; role: string; key?: string; startedAt: number; endedAt?: number }

/** Where a dialog asked from: the agent's step it came with, or nothing found. */
export type DialogFrom = { step: Pick<AgentStep, "kind" | "name" | "role" | "key"> } | { unknown: true };

/** How long after the agent's step ended a dialog still counts as coming from it (a native click returns before the dialog event). */
export const DIALOG_AFTER_STEP_MS = 1500;
/** Names are cut to this many characters, as the snapshot's own description cuts them. */
const NAME_MAX = 60;

/** The verb automation.ts announces a step with ("Click", "Fill", "Choose", "Hover", "Press Enter", "Scroll to"), as a kind. */
export function stepKindOf(verb: string): { kind: StepKind; key?: string } {
  const v = verb.trim();
  if (v === "Click") return { kind: "used" };
  if (v === "Fill") return { kind: "typed" };
  if (v === "Choose") return { kind: "picked" };
  if (v === "Hover") return { kind: "pointed" };
  const press = /^Press (.{1,40})$/.exec(v);
  if (press?.[1]) return { kind: "pressed", key: press[1] };
  return { kind: "none" };
}

/** True when a dialog that arrived at `at` came with this step: while it ran, or within DIALOG_AFTER_STEP_MS after it ended. */
export function stepCaused(step: Pick<AgentStep, "startedAt" | "endedAt">, at: number): boolean {
  if (at < step.startedAt) return false;
  return step.endedAt === undefined || at - step.endedAt <= DIALOG_AFTER_STEP_MS;
}

/**
 * What to keep for a dialog that arrived at `at` on a tab the agent drives, given that tab's last step. A leave-page question is
 * kept only when a step caused it (it already says what it is about); every other dialog says Mini couldn't tell when none did.
 */
export function dialogFromOf(step: AgentStep | undefined, dialog: DialogKind, at: number): DialogFrom | null {
  if (step && step.kind !== "none" && stepCaused(step, at)) return { step: { kind: step.kind, name: step.name, role: step.role, ...(step.key ? { key: step.key } : {}) } };
  return dialog === "beforeunload" ? null : { unknown: true };
}

const clip = (s: string) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > NAME_MAX ? `${t.slice(0, NAME_MAX - 1)}…` : t;
};

/** The control in words: “Remove”, or "a button" when it has no name, or "a control". */
function controlWords(name: string, role: string): string {
  const n = clip(name);
  if (n) return `“${n}”`;
  const r = clip(role).toLowerCase();
  if (!r || r === "generic" || r === "none") return "a control";
  return `${/^[aeiou]/.test(r) ? "an" : "a"} ${r}`;
}

/**
 * The dialog's line: "Asked right after the agent used “Remove”." (typed into, picked an option in, pointed at, pressed Enter in),
 * or "Mini couldn't tell which part of the page asked." when no step of the agent's came with it.
 */
export function dialogFromLine(f: DialogFrom): string {
  if ("unknown" in f) return "Mini couldn't tell which part of the page asked.";
  const { kind, name, role, key } = f.step;
  const what = controlWords(name, role);
  switch (kind) {
    case "used": return `Asked right after the agent used ${what}.`;
    case "typed": return `Asked right after the agent typed into ${what}.`;
    case "picked": return `Asked right after the agent picked an option in ${what}.`;
    case "pointed": return `Asked right after the agent pointed at ${what}.`;
    case "pressed": return name || role ? `Asked right after the agent pressed ${key ?? "a key"} in ${what}.` : `Asked right after the agent pressed ${key ?? "a key"}.`;
    default: return "Mini couldn't tell which part of the page asked.";
  }
}

/** A page that raises this many dialogs inside DIALOG_LOOP_WINDOW_MS is offered "Stop this page asking". */
export const DIALOG_LOOP_COUNT = 3;
export const DIALOG_LOOP_WINDOW_MS = 30_000;
/** How many dialog times are kept for one tab. */
const BURST_KEPT = 10;

/** A leave-page question is never counted: dismissing it means staying, which could trap the tab. */
export const countsForLoop = (d: DialogKind): boolean => d !== "beforeunload";

/** Dialog times on a tab (only times, never the page's words) with one more at `at`: those inside the window, and whether it is a loop. */
export function dialogBurst(times: readonly number[], at: number): { times: number[]; looping: boolean } {
  const kept = [...times.filter((t) => t > at - DIALOG_LOOP_WINDOW_MS && t <= at), at].slice(-BURST_KEPT);
  return { times: kept, looping: kept.length >= DIALOG_LOOP_COUNT };
}

/** The web site of an address: only http and https have one here. about:blank, file:, data:, empty and bad addresses give "". */
export function webOriginOf(url?: string): string {
  try { const u = new URL(url ?? ""); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; }
}

export const PAGE_LOOP_LINE = "This page keeps asking.";
export const PAGE_LOOP_BUTTON = "Stop this page asking";
export const PAGE_STOPPED_TOAST = "This page can't ask again until you leave it.";
