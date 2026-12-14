// "Rename tab…": a person-chosen name for a Browser tab. The dialog (frame/sidebar/RenameTab.tsx) asks for it; only the tab id and a
// plain-text name cross to the Browser, as one action. The Browser offers `rename` on a tab that may be renamed, and `renameReset`
// only on a tab that already has a custom name (the host drops unknown entry fields, so an action id is what carries that).
// Pure, apart from the one signal the sidebar menu and the dialog share.
import { signal } from "@preact/signals";
import { BROWSER_APP } from "./labs";
import { isPrivate } from "./rooms";
import { entries } from "./sidebar";
import { keyOf, type SbEntry } from "./sidebarModel";

/** The Browser's actions: set a tab's name (with the `name`), and clear it. */
export const TAB_RENAME_ACTION = "rename";
export const TAB_RENAME_RESET_ACTION = "renameReset";
/** The longest name kept, in characters. */
export const TAB_NAME_MAX = 60;

/** The tab being renamed: its row key, and the title it had when the dialog opened. Nothing else is held, so the live row decides. */
export interface RenameTabAsk { key: string; current: string }
export const renameTabAsk = signal<RenameTabAsk | null>(null);

/** The name as it is kept: spaces, tabs and new lines folded into one space, trimmed, cut at the limit (by whole characters, so an emoji is never split). Empty when nothing is left. Plain text only. */
export function cleanTabName(s: string): string {
  return Array.from(s.replace(/\s+/g, " ").trim()).slice(0, TAB_NAME_MAX).join("").trim();
}

/** An open Browser tab the Browser offers to rename; never a private, redacted or agent-owned one. */
export function canRenameTab(e: SbEntry | null | undefined): e is SbEntry {
  return !!e && e.kind === "tab" && e.appId === BROWSER_APP && !isPrivate(e) && !e.state?.agent
    && !!e.actions?.some((a) => a.id === TAB_RENAME_ACTION);
}

/** Whether the person has already named this tab (the Browser then offers the reset action). */
export const hasCustomName = (e: SbEntry): boolean => !!e.actions?.some((a) => a.id === TAB_RENAME_RESET_ACTION);

/** The tab's live row, or null when it is gone or may no longer be renamed. */
export function liveTab(key: string): SbEntry | null {
  const e = entries.value.find((x) => keyOf(x) === key);
  return canRenameTab(e) ? e : null;
}

/** Open the dialog for `e`, when it may be renamed. */
export function askToRename(e: SbEntry): void {
  if (canRenameTab(e)) renameTabAsk.value = { key: keyOf(e), current: e.title };
}
