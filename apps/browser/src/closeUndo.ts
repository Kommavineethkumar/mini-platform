// Close a tab with Undo (flow TAB-03): a tab the person closes in the Browser's own view (Cmd+W, the tab strip's ×, a middle
// click, a page note's Close tab) goes at once, and a quiet toast says so with Undo for `CLOSE_UNDO_MS`. Undo brings that very
// tab back, in front, with its address, group, pin, profile and scroll (tabActions.ts `undoCloseTab`). A private, agent or
// blank tab is never kept in recently closed tabs, so its close says nothing and offers no Undo. Closes from the core
// sidebar answer `undo: UNDO_CLOSE_ACTION` instead, and the shell shows its own toast (ui/shell frame/sidebar/closeUndo.ts).
// Close unpinned tabs (More menu) closes many tabs as one batch in the same ring and offers ONE Undo for all of them. The ring holds
// `CLOSED_CAP` records, so one press closes at most that many (the toast says how many are still open). Close duplicate tabs (also in
// More) does the same for the extra tabs on a page another tab already shows, and shares the guard against two batches at once.
import { pageTitle } from "./core/url";
import { dismissToast, quietToast } from "./live";
import { mini, viewInstance } from "./mini";
import { tabs } from "./state";
import { closeDuplicateTabs, closeTabOutcome, closeUnpinnedTabs, duplicatesToCloseNow, reopenClosed, undoCloseTab, unpinnedToClose } from "./tabActions";

export { canCloseDuplicateTabs, canCloseUnpinned, UNDO_CLOSE_ACTION } from "./tabActions";
/** How long the toast's Undo stays up (the tab stays in recently closed tabs much longer). */
export const CLOSE_UNDO_MS = 10_000;

/** What the toast says: “Closed “Title”.”, the title cut to fit. */
export function closedWords(t: { title: string; url: string }): string {
  const name = pageTitle(t).trim().slice(0, 50) || "the tab";
  return `Closed “${name}”.`;
}

/** A close offer belongs to its original visit, even when a context change returns to the same account/workspace. */
function closeVisit() {
  const scope = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project, viewInstance()]);
  const openedIn = scope();
  let retired = false, used = false;
  let off = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let toastId: number | undefined;
  const current = () => !retired && scope() === openedIn;
  const dispose = () => { retired = true; clearTimeout(timer); off(); };
  off = mini.on("context", () => {
    if (scope() === openedIn) return;
    if (toastId !== undefined) dismissToast(toastId);
    dispose();
  });
  const offer = (say: typeof quietToast, words: string, run: () => Promise<void>): boolean => {
    if (!current()) return false;
    const id = say(words, {
      label: "Undo",
      run: () => {
        if (used || !current()) return;
        used = true;
        clearTimeout(timer);
        void run().finally(dispose);
      },
    }, CLOSE_UNDO_MS);
    if (say === quietToast) toastId = id;
    if (!current()) { if (toastId !== undefined) dismissToast(toastId); return false; }
    if (!used) timer = setTimeout(dispose, CLOSE_UNDO_MS);
    return true;
  };
  return { current, dispose, offer };
}

/** Close tab `id` for the person and, when it can come back, offer Undo on a quiet toast. Answers whether Undo was offered. */
export async function closeTabWithUndo(id: string, deps: { toast?: typeof quietToast; toastError?: (text: string) => void } = {}): Promise<boolean> {
  const t = tabs.value.tabs.find((x) => x.id === id);
  if (!t) return false;
  const words = closedWords(t);
  const visit = closeVisit();
  let offered = false;
  try {
    const outcome = await closeTabOutcome(id);
    if (!visit.current()) return false;
    const fail = deps.toastError ?? ((text: string) => mini.ui.toastError(text));
    if (outcome === "history-unconfirmed" && !tabs.peek().tabs.some(row => row.id === id)) {
      fail(`${words} Browser couldn’t confirm it was saved for reopening.`);
    }
    if (outcome !== "remembered") return false;
    const say = deps.toast ?? quietToast;
    offered = visit.offer(say, words, async () => {
      try {
        const back = await undoCloseTab(id);
        if (visit.current() && !back) fail("That tab can’t be brought back now. It may be open again already.");
      } catch {
        if (visit.current()) fail("Browser couldn’t confirm Undo. Check whether the tab reopened before trying again.");
      }
    });
    return offered;
  } finally { if (!offered) visit.dispose(); }
}

let closingMany = false;

type CloseDeps = { toast?: typeof quietToast; toastError?: (text: string) => void };

/** One batch close with one toast and one Undo: what to pick, how to close it, and the words for the toast. */
interface ManyPlan {
  pick: () => { ids: string[]; left: number };
  close: (ids: string[]) => ReturnType<typeof closeUnpinnedTabs>;
  /** Said when `pick` finds nothing. */
  empty: string;
  /** What one closed tab is called, singular: “Closed 3 tabs.” */
  noun: string;
  /** Said when `left` more tabs qualified than one press can close. */
  moreWords: (left: number) => string;
}

/** Pick the tabs now, not when the menu was drawn, close them as one batch, and offer one Undo that brings all of them back. Answers whether anything closed. */
async function closeManyWithUndo(plan: ManyPlan, deps: CloseDeps): Promise<boolean> {
  if (closingMany) return false;
  const say = deps.toast ?? quietToast;
  const fail = deps.toastError ?? ((text: string) => mini.ui.toastError(text));
  const { ids, left } = plan.pick();
  if (!ids.length) { say(plan.empty); return false; }
  closingMany = true;
  const visit = closeVisit();
  let offered = false;
  try {
    let result: Awaited<ReturnType<typeof closeUnpinnedTabs>> | undefined;
    try { result = await plan.close(ids); } catch { result = undefined; } finally { closingMany = false; }
    if (!visit.current()) return !!result?.closed.length;
    if (!result?.closed.length) { fail("Browser couldn’t close those tabs just now. Nothing was closed."); return false; }
    const { closed, evicted } = result;
    let words = `Closed ${closed.length} ${plan.noun}${closed.length === 1 ? "" : "s"}.`;
    if (left > 0) words += ` ${plan.moreWords(left)}`;
    if (evicted > 0) words += ` ${evicted} older closed ${evicted === 1 ? "tab was" : "tabs were"} forgotten to make room.`;
    offered = visit.offer(say, words, async () => {
      try {
        const back = await reopenClosed(closed);
        if (!visit.current()) return;
        if (back.length === 0) fail("Those tabs can’t be brought back now. They may be open again already.");
        else if (back.length < closed.length) say(`Brought back ${back.length} of ${closed.length} tabs.`);
      } catch {
        if (visit.current()) fail("Browser couldn’t confirm Undo. Check which tabs reopened before trying again.");
      }
    });
    return true;
  } finally { if (!offered) visit.dispose(); }
}

/**
 * Close this pane's unpinned tabs as one batch and offer one Undo that brings all of them back. Answers whether anything closed.
 * It works out the tabs now, not when the menu was drawn, so a stale row never closes a tab that was pinned since.
 */
export const closeUnpinnedWithUndo = (deps: CloseDeps = {}): Promise<boolean> => closeManyWithUndo({
  pick: unpinnedToClose, close: closeUnpinnedTabs, empty: "Nothing to close.", noun: "tab",
  moreWords: (left) => `${left} more ${left === 1 ? "is" : "are"} still open.`,
}, deps);

/**
 * Close the extra tabs on a page another tab already shows, as one batch with one Undo. Answers whether anything closed. The extras are
 * worked out when the row is pressed, and a tab that changed since stays open (tabActions.ts `closeDuplicateTabs`).
 */
export const closeDuplicatesWithUndo = (deps: CloseDeps = {}): Promise<boolean> => closeManyWithUndo({
  pick: duplicatesToCloseNow, close: closeDuplicateTabs, empty: "No duplicate tabs.", noun: "duplicate tab",
  moreWords: (left) => `${left} more ${left === 1 ? "duplicate is" : "duplicates are"} still open.`,
}, deps);
