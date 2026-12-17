// Before and now (Labs, Builder setting `labsCompare`, off by default; design: docs/design/builder-compare.md). On the working
// screen a Compare button lays the version before the last change over the app as it is now, split by a line you drag (or move
// with the arrow keys): left of the line is before, right of it is now. "Before" and "Now" at the line's foot show all of one
// side. It answers "what did that change actually do?" by looking, not by reading a list.
//
// Nothing here widens what the app may do: the earlier version runs in a second copy of the same sandboxed preview (opaque
// origin, the same CSP, the same start data), and while comparing neither copy takes clicks, so nothing in either app is pressed.

import type { AppDraft } from "./types";
import { splitPointed } from "./point";

/** The Builder setting that turns the lab on. */
export const COMPARE_SETTING = "labsCompare";

export function compareOn(settings: Record<string, unknown> | undefined | null): boolean {
  return settings?.[COMPARE_SETTING] === true;
}

/** The version before the current one, and the person's words for the change that replaced it. Null when there is none. */
export interface Before { html: string; ask: string }

export function beforeOf(app: AppDraft | undefined): Before | null {
  if (!app) return null;
  const turn = app.turns[app.head];
  if (!turn?.parent || turn.parent === turn.sha) return null;
  const html = app.snapshots[turn.parent];
  if (typeof html !== "string") return null;
  return { html, ask: splitPointed(turn.ask).said };
}

/** Where the line may sit, in percent of the app's width. */
export const clampSplit = (x: number): number => (Number.isFinite(x) ? Math.min(100, Math.max(0, Math.round(x))) : 50);

/** The line after a key: arrows move 5 (Shift 20), Home shows all of now, End all of before. Null: the key is not the line's. */
export function splitKey(x: number, key: string, shift = false): number | null {
  const step = shift ? 20 : 5;
  switch (key) {
    case "ArrowLeft": case "ArrowDown": return clampSplit(x - step);
    case "ArrowRight": case "ArrowUp": return clampSplit(x + step);
    case "Home": return 0;
    case "End": return 100;
    default: return null;
  }
}

/** "Before “make it green”": what the left side is, in the person's own words, cut to fit the label. */
export function beforeLabel(b: Before): string {
  const said = b.ask.replace(/\s+/g, " ").trim();
  if (!said) return "Before";
  return `Before “${said.length > 36 ? `${said.slice(0, 35)}…` : said}”`;
}
