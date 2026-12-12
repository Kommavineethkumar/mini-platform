// Close a tab with Undo (flow TAB-03): a tab the person closes in the Browser's own view (Cmd+W, the tab strip's ×, a middle
// click, a page note's Close tab) goes at once, and a quiet toast says so with Undo for `CLOSE_UNDO_MS`. Undo brings that very
// tab back, in front, with its address, group, pin, profile and scroll (tabActions.ts `undoCloseTab`). A private, agent or
// blank tab is never kept in recently closed tabs, so its close says nothing and offers no Undo. Closes from the core
// sidebar answer `undo: UNDO_CLOSE_ACTION` instead, and the shell shows its own toast (ui/shell frame/sidebar/closeUndo.ts).
import { pageTitle } from "./core/url";
import { quietToast } from "./live";
import { mini } from "./mini";
import { tabs } from "./state";
import { closeTab, undoCloseTab } from "./tabActions";

export { UNDO_CLOSE_ACTION } from "./tabActions";
/** How long the toast's Undo stays up (the tab stays in recently closed tabs much longer). */
export const CLOSE_UNDO_MS = 10_000;

/** What the toast says: “Closed “Title”.”, the title cut to fit. */
export function closedWords(t: { title: string; url: string }): string {
  const name = pageTitle(t).trim().slice(0, 50) || "the tab";
  return `Closed “${name}”.`;
}

/** Close tab `id` for the person and, when it can come back, offer Undo on a quiet toast. Answers whether Undo was offered. */
export async function closeTabWithUndo(id: string, deps: { toast?: typeof quietToast; toastError?: (text: string) => void } = {}): Promise<boolean> {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (!t) return false;
  const words = closedWords(t);
  const kept = await closeTab(id);
  if (!kept) return false;
  const say = deps.toast ?? quietToast;
  const fail = deps.toastError ?? ((text: string) => mini.ui.toastError(text));
  say(words, {
    label: "Undo",
    run: () => {
      void undoCloseTab(id).then((back) => {
        if (!back) fail("That tab can’t be brought back now. It may be open again already.");
      }, () => fail("Browser couldn’t confirm Undo. Check whether the tab reopened before trying again."));
    },
  }, CLOSE_UNDO_MS);
  return true;
}
