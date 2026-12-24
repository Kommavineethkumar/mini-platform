// "undo", "take it back", "what did I just do": what was changed from the launcher (state/launcherUndo.ts) as rows, newest first,
// where Return takes that one back. Pure.
import type { ActionInfo } from "@mini/types";
import { matches } from "../../state/crossSearch";
import type { LauncherChange } from "../../state/launcherUndo";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { UNDO_PREFIX, undoAction } from "./barUndo";

export const CHANGES_GROUP_KEY = "launcher:changes";
export const CHANGES_GROUP_TITLE = "Take back";
const PREFIX = "change:";

const THAT = "(?: (?:that|this|it|the last (?:one|thing|change)|my last (?:one|thing|change)|last))?";
const ASKS = new RegExp(`^(?:please )?(?:undo${THAT}|take (?:that|this|it) back|take back${THAT}|put (?:that|it) back|what did i (?:just )?(?:do|change))$`);
/** `words`: what follows "undo", which names one of them. Null when what is typed does not ask. */
export function readUndoAsk(typed: string): { words: string } | null {
  const t = typed.toLowerCase().replace(/[?.!]+$/, "").replace(/\s+/g, " ").trim();
  if (ASKS.test(t)) return { words: "" };
  const named = /^undo (.+)$/.exec(t);
  return named?.[1] ? { words: named[1] } : null;
}

const MINUTE = 60_000;
export function agoSaid(at: number, now: number): string {
  const min = Math.floor((now - at) / MINUTE), h = Math.floor(min / 60), d = Math.floor(h / 24);
  return min < 1 ? "Just now" : min < 60 ? `${min} min ago` : h < 24 ? `${h} ${h === 1 ? "hour" : "hours"} ago` : `${d} ${d === 1 ? "day" : "days"} ago`;
}

/**
 * The rows. One that an app takes back is there only while the app still lists the action for it, and is the same row as the bar's
 * one undo, so its confirm step is the same too. Here it stays longer than the bar's ten minutes: the person asked for it.
 */
export function changeItems(changes: readonly LauncherChange[], ask: { words: string } | null, actions: readonly ActionInfo[], now: number): PaletteItem[] {
  if (!ask) return [];
  return changes.flatMap((c): PaletteItem[] => {
    if (ask.words && !matches(ask.words, c.line, c.undo?.line)) return [];
    const row = { kind: "view", title: c.line, icon: "history" } as const, when = agoSaid(c.at, now);
    if (!c.undo) return [{ ...row, id: `${PREFIX}${c.id}`, sub: when, data: { change: c } }];
    const action = undoAction(c.undo, actions, c.workspace, c.undo.at);
    // An app that only said the name of its action leaves the row to say which thing it was about.
    return action ? [{ ...row, id: `${UNDO_PREFIX}${c.id}`, sub: [when, c.undo.appName, c.line === c.undo.from ? c.undo.line : null].filter(Boolean).join(" · "), data: { undo: c.undo, action } }] : [];
  });
}
export const changeOf = (it: PaletteItem | undefined): LauncherChange | null => (it?.id.startsWith(PREFIX) ? (it.data as { change: LauncherChange }).change : null);

/** They lead, after `keep` groups. */
export function placeChanges(groups: PaletteGroup[], items: readonly PaletteItem[], keep = 0): PaletteGroup[] {
  if (!items.length) return groups;
  return [...groups.slice(0, keep), { kind: "view", key: CHANGES_GROUP_KEY, title: CHANGES_GROUP_TITLE, items: [...items] }, ...groups.slice(keep)];
}
