// "Add to a task…": put a link to something in your app on a Board task, from any app (CONTRACT § 3.8, the `task.link` intent).
//
//   import { TASK_LINK_ICON, TASK_LINK_LABEL, taskLink } from "@mini/sdk/taskLink";
//   <MenuItem icon={TASK_LINK_ICON} onClick={() => void mini.intents.send(taskLink(item.name, { view: "main", params: { itemId: item.id } }))}>{TASK_LINK_LABEL}</MenuItem>
//
// Board asks the person which task it goes on and writes nothing before that. The app a link belongs to is the one Mini says it
// came from, so there is no field for it here. Pure: no host calls, so a view, a worker and a test can all use it.
import type { IntentBack } from "@mini/types";

export const TASK_LINK_INTENT = "task.link";
/** The menu row, the same words and icon in every app. */
export const TASK_LINK_LABEL = "Add to a task…";
export const TASK_LINK_ICON = "kanban";
/** The longest title a link keeps, in UTF-16 units. */
export const TASK_LINK_TITLE_MAX = 120;

export interface TaskLinkData { [key: string]: unknown; title: string; back: IntentBack }
export interface TaskLink { intent: typeof TASK_LINK_INTENT; data: TaskLinkData }

/** Line breaks, control characters and marks that reorder text. A joiner stays: it holds one emoji together. */
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gu;

/** What a person sees as single characters, so a cut never leaves half of an emoji. */
function characters(text: string): Iterable<string> {
  const Segmenter = typeof Intl === "undefined" ? undefined : Intl.Segmenter;
  return Segmenter ? Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment) : [...text];
}

/** `raw` as one line of at most `max`, cut between characters and marked with "…" when it was longer. "" when there are no words in it. */
export function taskLinkTitle(raw: unknown, max = TASK_LINK_TITLE_MAX): string {
  if (typeof raw !== "string") return "";
  // A very long text is not walked to its end. Half of a pair (from this cut, or as it came) is dropped.
  const line = raw.slice(0, max * 16).replace(/\p{Cs}/gu, "").replace(UNSEEN, " ").replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  let out = "";
  for (const c of characters(line)) {
    if (out.length + c.length > max - 1) break;
    out += c;
  }
  return `${out.trimEnd()}…`;
}

/**
 * What to send with `mini.intents.send`: a title to show on the task, and the view params that open the thing again in your app.
 * Ids only, at most 1 KB of plain JSON: Board refuses more. Nothing else of the thing travels.
 */
export function taskLink(title: string, back: IntentBack): TaskLink {
  return { intent: TASK_LINK_INTENT, data: { title: taskLinkTitle(title) || "Untitled", back: { view: back.view, params: { ...back.params } } } };
}
