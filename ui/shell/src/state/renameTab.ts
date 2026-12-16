// "Rename tab…": a person-chosen name for a Browser tab. The dialog (frame/sidebar/RenameTab.tsx) asks for it; only the tab id and a
// plain-text name cross to the Browser, as one action. The Browser offers `rename` on a tab that may be renamed, and `renameReset`
// only on a tab that already has a custom name (the host drops unknown entry fields, so an action id is what carries that).
// "Rename group…" reuses the same dialog for the group of the tab whose menu it came from: the Browser offers `renameGroup` on a
// grouped tab, and the new name crosses as that tab's action, so the shell never needs a group id of its own.
// Pure, apart from the one signal the sidebar menu and the dialog share.
import { signal } from "@preact/signals";
import { BROWSER_APP } from "./labs";
import { isPrivate } from "./rooms";
import { entries } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";

/** The Browser's actions: set a tab's name (with the `name`), and clear it. */
export const TAB_RENAME_ACTION = "rename";
export const TAB_RENAME_RESET_ACTION = "renameReset";
/** The Browser's action that renames the group of the tab it is sent for (with the `name`). */
export const GROUP_RENAME_ACTION = "renameGroup";
/** The longest name kept, in characters. */
export const TAB_NAME_MAX = 60;
/** The longest group name kept, in characters (the Browser's own limit). */
export const GROUP_NAME_MAX = 40;

/**
 * What is being renamed: the row key of the tab, the name it had when the dialog opened, and whether it is that tab's group.
 * Nothing else is held, so the live row decides.
 */
export interface RenameTabAsk { key: string; current: string; group?: boolean }
export const renameTabAsk = signal<RenameTabAsk | null>(null);

/** The name as it is kept: spaces, tabs and new lines folded into one space, trimmed, cut at the limit (by whole characters, so an emoji is never split). Empty when nothing is left. Plain text only. */
export function cleanTabName(s: string, max = TAB_NAME_MAX): string {
  return Array.from(s.replace(/\s+/g, " ").trim()).slice(0, max).join("").trim();
}

/** An open Browser tab the Browser offers to rename; never a private, redacted or agent-owned one. */
export function canRenameTab(e: SbEntry | null | undefined): e is SbEntry {
  return !!e && e.kind === "tab" && e.appId === BROWSER_APP && !isPrivate(e) && !e.state?.agent
    && !!e.actions?.some((a) => a.id === TAB_RENAME_ACTION);
}

/** A grouped open Browser tab whose group the Browser offers to rename; never a private, redacted or agent-owned one. */
export function canRenameGroup(e: SbEntry | null | undefined): e is SbEntry {
  return !!e && e.kind === "tab" && e.appId === BROWSER_APP && !isPrivate(e) && !e.state?.agent && !!e.group
    && !!e.actions?.some((a) => a.id === GROUP_RENAME_ACTION);
}

/** Whether the person has already named this tab (the Browser then offers the reset action). */
export const hasCustomName = (e: SbEntry): boolean => !!e.actions?.some((a) => a.id === TAB_RENAME_RESET_ACTION);

/** The tab's live row, or null when it is gone or it (or, for `group`, its group) may no longer be renamed. */
export function liveTab(key: string, group = false): SbEntry | null {
  const e = entries.value.find((x) => keyOf(x) === key);
  if (group) return canRenameGroup(e) ? e : null;
  return canRenameTab(e) ? e : null;
}

/**
 * Whether a double-click or F2 on a tab row means "rename": not with Cmd, Ctrl, Shift or Alt held (those belong to picking and
 * range gestures), and not while the pair lab is on (a tap on a tab there already has its own meaning).
 */
export function wantsRenameGesture(ev: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, pairLabOn: boolean): boolean {
  return !pairLabOn && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey;
}

/** Open the dialog for `e`, when it may be renamed. */
export function askToRename(e: SbEntry): void {
  if (canRenameTab(e)) renameTabAsk.value = { key: keyOf(e), current: e.title };
}

/** Open the dialog for the group of `e`, when that group may be renamed. */
export function askToRenameGroup(e: SbEntry): void {
  if (canRenameGroup(e)) renameTabAsk.value = { key: keyOf(e), current: e.group?.title ?? "", group: true };
}
