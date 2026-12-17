// Tab for the desk in the command bar (labs.desktab; state/deskTabStore.ts): the move of the moment, for when the keyboard is in a
// pane (Tab and Esc stay with the app there), and Ignore. commands.ts lists these and runs them by name. With the lab off, or no
// move to finish, there are no rows and the names do nothing.
import { moveWords } from "../state/deskTab";
import { deskTabBusy, deskTabDone, deskTabNext, deskTabUndo, deskTabUndone, finishDeskTab, ignoreDeskTab, undoDeskTab } from "../state/deskTabStore";
import { undoWords } from "../state/deskTabUndo";
import { labDeskTab } from "../state/labs";
import { paletteOpen } from "../state/store";

export const DESKTAB_FINISH = "desktab.finish";
export const DESKTAB_IGNORE = "desktab.ignore";
export const DESKTAB_UNDO = "desktab.undo";
export const DESKTAB_NAMES: readonly string[] = [DESKTAB_FINISH, DESKTAB_IGNORE, DESKTAB_UNDO];

/** The Done line offers Undo now. */
const undoOffered = (): boolean => !!deskTabDone.value && !deskTabUndone.value && !!deskTabUndo.value?.ok && !deskTabBusy.value;

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

/** The command bar's rows for the move of the moment (none with the lab off or nothing to finish), or Undo of the one just done. */
export function deskTabPaletteCommands(): Row[] {
  if (!labDeskTab.value) return [];
  const undo = deskTabUndo.value;
  if (undoOffered() && undo?.ok) {
    return [{ name: DESKTAB_UNDO, title: "Undo the repeated move", sub: `${undoWords(undo)}. Only that move.`, icon: "history", keywords: ["tab for the desk", "undo", "take back", "labs"], available: undoOffered }];
  }
  const next = deskTabNext.value;
  if (!next) return [];
  const words = moveWords(next.suggestion);
  const keywords = ["tab for the desk", "finish", "repeat", "again", "next", "same again", "flash fill", "labs"];
  return [
    { name: DESKTAB_FINISH, title: "Finish the repeated move", sub: `${words}. Once, then it stops.`, icon: "right", keywords, available: () => !!deskTabNext.value },
    { name: DESKTAB_IGNORE, title: "Ignore the repeated move", sub: `Don't offer “${words.slice(0, 60)}” again`, icon: "x", keywords: [...keywords, "ignore", "not now", "dismiss"], available: () => !!deskTabNext.value },
  ];
}

/** Run `desktab.finish`, `desktab.ignore` or `desktab.undo`. False for a name that is not one, with the lab off, or with nothing to do. */
export function runDeskTabCommand(name: string): boolean {
  if (!labDeskTab.peek() || !DESKTAB_NAMES.includes(name)) return false;
  if (name === DESKTAB_UNDO) {
    if (!undoOffered()) return false;
    paletteOpen.value = false;
    void undoDeskTab();
    return true;
  }
  if (!deskTabNext.peek()) return false;
  paletteOpen.value = false;
  if (name === DESKTAB_IGNORE) ignoreDeskTab();
  else void finishDeskTab();
  return true;
}
