// Close a tab with Undo (flow TAB-03): a tab the person closes in the Browser's own view (Cmd+W, the tab strip's ×, a middle
// click, a page note's Close tab) goes at once, and a quiet toast says so with Undo for `CLOSE_UNDO_MS`. Undo brings that very
// tab back, in front, with its address, group, pin, profile and scroll (tabActions.ts `undoCloseTab`). A private, agent or
// blank tab is never kept in recently closed tabs, so its close says nothing and offers no Undo. Closes from the core
// sidebar answer `undo: UNDO_CLOSE_ACTION` instead, and the shell shows its own toast (ui/shell frame/sidebar/closeUndo.ts).
// Close unpinned tabs (More menu) closes many tabs as one batch in the same ring and offers ONE Undo for all of them. The ring holds
// `CLOSED_CAP` records, so one press closes at most that many (the toast says how many are still open).
import { pageTitle } from "./core/url";
import { quietToast } from "./live";
import { mini } from "./mini";
import { tabs } from "./state";
import { closeTabOutcome, closeUnpinnedTabs, reopenClosed, undoCloseTab, unpinnedToClose } from "./tabActions";

export { canCloseUnpinned, UNDO_CLOSE_ACTION } from "./tabActions";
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
  const { account, workspace, project } = mini.context ?? {};
  const outcome = await closeTabOutcome(id);
  const fail = deps.toastError ?? ((text: string) => mini.ui.toastError(text));
  if (outcome === "history-unconfirmed" && mini.context?.account === account && mini.context?.workspace === workspace &&
      mini.context?.project === project && !tabs.peek().tabs.some(row => row.id === id)) {
    fail(`${words} Browser couldn’t confirm it was saved for reopening.`);
  }
  if (outcome !== "remembered") return false;
  const say = deps.toast ?? quietToast;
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

let closingMany = false;

/**
 * Close this pane's unpinned tabs as one batch and offer one Undo that brings all of them back. Answers whether anything closed.
 * It works out the tabs now, not when the menu was drawn, so a stale row never closes a tab that was pinned since.
 */
export async function closeUnpinnedWithUndo(deps: { toast?: typeof quietToast; toastError?: (text: string) => void } = {}): Promise<boolean> {
  if (closingMany) return false;
  const say = deps.toast ?? quietToast;
  const fail = deps.toastError ?? ((text: string) => mini.ui.toastError(text));
  const { ids, left } = unpinnedToClose();
  if (!ids.length) { say("Nothing to close."); return false; }
  closingMany = true;
  let result: Awaited<ReturnType<typeof closeUnpinnedTabs>> | undefined;
  try { result = await closeUnpinnedTabs(ids); } catch { result = undefined; } finally { closingMany = false; }
  if (!result?.closed.length) { fail("Browser couldn’t close those tabs just now. Nothing was closed."); return false; }
  const { closed, evicted } = result;
  let words = `Closed ${closed.length} ${closed.length === 1 ? "tab" : "tabs"}.`;
  if (left > 0) words += ` ${left} more ${left === 1 ? "is" : "are"} still open.`;
  if (evicted > 0) words += ` ${evicted} older closed ${evicted === 1 ? "tab was" : "tabs were"} forgotten to make room.`;
  say(words, {
    label: "Undo",
    run: () => {
      void reopenClosed(closed).then((back) => {
        if (back.length === 0) fail("Those tabs can’t be brought back now. They may be open again already.");
        else if (back.length < closed.length) say(`Brought back ${back.length} of ${closed.length} tabs.`);
      }, () => fail("Browser couldn’t confirm Undo. Check which tabs reopened before trying again."));
    },
  }, CLOSE_UNDO_MS);
  return true;
}
