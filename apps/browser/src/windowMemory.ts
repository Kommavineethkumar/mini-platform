// Reopen closed window (storage part). A Browser view shown in a pop-out window keeps one small record of tab ids under
// `browser.window.<instance>` (core/windows.ts decides what is in it). The tab list is shared by every window and a closed
// window never closes its tabs, so the record is all "Reopen closed window" needs. Ids only: no address, no title.
import { effect } from "@preact/signals";
import { elementView } from "./elementView";
import { AtomicUnsupportedError, hostKv, storedOwners } from "./handoffClaim";
import { mini, onSlot, viewInstance, viewSlot } from "./mini";
import { heldTabs } from "./pages";
import { ready, tabs } from "./state";
import {
  parseWindowRecord, pruneWindowRecords, windowRecordOf, WINDOW_PREFIX, WINDOW_REFRESH_MS,
  type WindowEntry, type WindowRecord,
} from "./core/windows";

/** Changes are written after this quiet time, so a burst of tab changes is one write. */
const WRITE_DELAY_MS = 1000;

export const windowKey = (instance: string) => `${WINDOW_PREFIX}${instance}`;
const workspace = () => mini.context?.workspace;

/** Every window record of this workspace, as stored. Throws when storage cannot be read. */
export async function listWindowRecords(): Promise<WindowEntry[]> {
  const kv = mini.kv;
  const rows = kv.getPrefix
    ? await kv.getPrefix<unknown>(WINDOW_PREFIX, 200, workspace())
    : await Promise.all((await kv.list(WINDOW_PREFIX, workspace())).slice(0, 200).map(async (key) => ({ key, value: await kv.get<unknown>(key, workspace()) })));
  return rows
    .filter((r) => r.value !== undefined)
    .map((r) => ({ instance: r.key.slice(WINDOW_PREFIX.length), record: parseWindowRecord(r.value), raw: r.value }));
}

/** Delete a record, best effort: a record left behind is dropped by a later boot. */
export async function dropWindowRecords(instances: readonly string[]): Promise<void> {
  await Promise.all(instances.map((i) => Promise.resolve(mini.kv.delete(windowKey(i), workspace())).catch(() => {})));
}

/**
 * Take a record so two views running "Reopen closed window" at once cannot both use it: the one whose exchange finds the stored
 * value unchanged gets it. A host without exchange deletes it plainly (a rare double window is acceptable). False: another
 * view took it first.
 */
export async function takeWindowRecord(instance: string, raw: unknown): Promise<boolean> {
  try {
    return await hostKv.compareExchange(windowKey(instance), raw, undefined);
  } catch (e) {
    if (!(e instanceof AtomicUnsupportedError)) throw e;
    await mini.kv.delete(windowKey(instance), workspace());
    return true;
  }
}

/** Put a taken record back after the window could not be opened, best effort, so the person can try again. */
export async function putWindowRecordBack(instance: string, raw: unknown): Promise<void> {
  try { await mini.kv.set(windowKey(instance), raw, workspace()); } catch { /* the tabs are still in the tab list */ }
}

/**
 * Keep this view's record while it is shown in a pop-out window: written after changes, refreshed every few seconds, marked
 * ended when the page goes away, deleted when the window holds no tab to bring back. Panes, the main window and "show one
 * element" windows write nothing. Also tidies old records once the tab list is loaded. Returns a stop function.
 */
export function startWindowMemory(): () => void {
  const key = () => windowKey(viewInstance());
  let written = false;
  let last: WindowRecord | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pruned = false;
  let stopped = false;

  const current = (ended?: number): WindowRecord | null => {
    if (viewSlot() !== "window" || elementView.peek()) return null;
    const t = tabs.peek();
    return windowRecordOf({ now: Date.now(), held: heldTabs(), activeId: t.activeId, tabs: t.tabs, ...(ended !== undefined ? { ended } : {}) });
  };

  async function tidy() {
    if (pruned || !ready.peek()) return;
    pruned = true;
    try {
      const gone = pruneWindowRecords(await listWindowRecords(), { now: Date.now(), self: viewInstance(), tabs: tabs.peek().tabs, owners: await storedOwners() });
      if (gone.length) await dropWindowRecords(gone);
    } catch { pruned = false; /* storage was not readable: try again at the next refresh */ }
  }

  async function write() {
    if (stopped) return;
    const rec = current();
    try {
      if (rec) { last = rec; written = true; await mini.kv.set(key(), rec, workspace()); }
      else if (written) { last = null; written = false; await mini.kv.delete(key(), workspace()); }
    } catch { /* best effort: the next change or refresh writes again */ }
    await tidy();
  }
  const later = () => { if (timer === undefined) timer = setTimeout(() => { timer = undefined; void write(); }, WRITE_DELAY_MS); };

  const onHide = () => {
    if (viewSlot() !== "window" || elementView.peek()) return;
    const rec = last ?? current();
    if (!rec) return;
    void Promise.resolve(mini.kv.set(key(), { ...rec, ended: Date.now() }, workspace())).catch(() => {});
  };

  const stopEffect = effect(() => { heldTabs(); tabs.value; elementView.value; later(); });
  const offSlot = onSlot(later);
  const beat = setInterval(() => void write(), WINDOW_REFRESH_MS);
  window.addEventListener("pagehide", onHide);
  return () => {
    stopped = true;
    stopEffect(); offSlot(); clearInterval(beat);
    if (timer !== undefined) clearTimeout(timer);
    window.removeEventListener("pagehide", onHide);
  };
}
