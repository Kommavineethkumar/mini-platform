// Passing paper's Copy in the Browser (core/duplicate.ts holds the rules): only on the person's press of Copy in Mini does the shell
// ask this view for a duplicate of the tab in front (`view.duplicate`), and only on their second press after Undo does it ask to
// close that copy again (`view.duplicate.discard`). Both go through the SDK's guard (`mini.duplicate`). Started by the main view.
import { NEVER_KV_KEY, readNeverList } from "./core/lookAgain";
import { makeBrowserDuplicate, type CopySource, type DuplicateDeps } from "./core/duplicate";
import { quietToast } from "./live";
import { mini } from "./mini";
import { activeTab, dispatch, ready, refreshTabs, tabs, uid } from "./state";
import { closeTab } from "./tabActions";

/** The Browser's own deps for a duplicate: this view's tab in front, the shared tab list, and its close button's close. */
export const browserDuplicateDeps: DuplicateDeps = {
  refusal: () => (ready.peek() ? null : "The Browser is still starting."),
  open: () => activeTab.peek(),
  never: async () => readNeverList(await mini.kv.get<unknown>(NEVER_KV_KEY)),
  // The address and the title only: the tab starts with no page here and no history, so the pane that opens it loads it fresh.
  // Kin: it keeps the tab it copies (`forkedFrom`, the Browser's own id for the tab in front), published as `forked`.
  openCopy: async (url: string, from: CopySource) => {
    const id = uid("t");
    await dispatch({
      type: "open", id, url, title: from.title, after: from.id, group: from.group ?? null, activate: false, now: Date.now(),
      ...(from.profile ? { profile: from.profile } : {}), forkedFrom: from.id,
    });
    return id;
  },
  read: async (id: string) => {
    await refreshTabs();
    return tabs.peek().tabs.find((t) => t.id === id) ?? null;
  },
  close: async (id: string) => { await closeTab(id); },
  note: (text: string) => { quietToast(text); },
};

/** Answer Passing paper's Copy in this view. Returns a function that stops answering. */
export function startDuplicate(deps: () => DuplicateDeps = () => browserDuplicateDeps): () => void {
  // Optional: an older SDK, or a test double, may have no `duplicate`.
  const dup = (mini as { duplicate?: typeof mini.duplicate }).duplicate;
  if (!dup) return () => {};
  const acts = makeBrowserDuplicate(deps);
  const offDup = dup.handle((req) => acts.duplicate(req));
  const offDiscard = dup.onDiscard((req) => acts.discard(req));
  return () => { offDup(); offDiscard(); };
}
