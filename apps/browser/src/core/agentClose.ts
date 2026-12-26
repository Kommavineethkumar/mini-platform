// Assistant closes tabs with approval, the rule: which of the tabs the assistant asked to close may actually be closed.
//
// Pure. It decides on the tab list it is given and touches nothing. The action that asks the person first and then closes the
// tabs (with the recently-closed ring and Undo that closeBatch already gives) is a later step; this only picks.
//
// Left open, and said so with the same reason words as browser.tabs.group.v1: a tab that is not there, pinned, or snoozed. Also
// left open: an agent tab, a start page or empty tab (closeBatch leaves those open too, because they are never remembered), and
// anything past the limit. A private tab or a Peek page reads as "not_found", so a guessed id never confirms that one exists.
// The answer carries ids and reasons only; nothing from a page's title or address is copied into it.
import { CLOSED_CAP, closedEntry } from "./closed";
import { keepsTime } from "./snooze";
import type { Tab } from "./types";

/**
 * Most tabs one call may close. One call must fit in the recently-closed ring so every tab it closes can be undone, and it stays
 * well below CLOSED_CAP so a call leaves part of the person's older recently-closed tabs in place (the ring drops the oldest past
 * CLOSED_CAP).
 */
export const AGENT_CLOSE_MAX = Math.floor(CLOSED_CAP / 2);

export type AgentCloseSkip = "not_found" | "agent" | "pinned" | "snoozed" | "blank" | "too_many";

export interface AgentClosePick {
  /** The ids that may be closed, in the order asked, at most `AGENT_CLOSE_MAX`. */
  close: string[];
  /** Each id left out, and why. */
  skipped: { id: string; reason: AgentCloseSkip }[];
  /** The tab in front is one of those closing. */
  closesFront: boolean;
}

export function pickClosable(tabs: readonly Tab[], ids: readonly string[], activeId: string | null): AgentClosePick {
  // A Map, so an id such as "__proto__" or "constructor" never reaches an object's own keys.
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const close: string[] = [];
  const skipped: AgentClosePick["skipped"] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const t = byId.get(id);
    const why: AgentCloseSkip | null =
      !t || t.private || t.peek ? "not_found"
      : t.agent ? "agent"
      : t.pinned ? "pinned"
      : keepsTime(t) ? "snoozed"
      // The same rule that makes closeBatch leave a tab open: a page it would not remember is not closed.
      : closedEntry(t, [], undefined, 0) === null ? "blank"
      : close.length >= AGENT_CLOSE_MAX ? "too_many"
      : null;
    if (why) skipped.push({ id, reason: why });
    else close.push(id);
  }
  return { close, skipped, closesFront: activeId !== null && close.includes(activeId) };
}
