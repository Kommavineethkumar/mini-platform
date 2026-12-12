// Look again (Labs) on the History page (BRW-18): the runtime. Each time the page is shown, the newest rows' pages get one local
// read of what Look again keeps for them (src/lookAgainBar.ts `readChange`, in the profile each was visited in); a page whose
// reading holds changes the person has not looked at yet wears "2 changes since Tue" (core/lookAgainHistory.ts), and a click on
// its row opens it at the change in a new tab (src/lookAgainReload.ts `openNewTabAtChange`).
//
// Nothing is read with the switch off, when History is shown in a private or Agent tab, or for a page Look again may not keep.
// Nothing is fetched and nothing leaves the device. What was looked up is dropped each time the page is shown again.
import { signal } from "@preact/signals";
import { barCount, barKey, type BarChange } from "./core/lookAgainBar";
import { historyLookups, type HistoryLookup } from "./core/lookAgainHistory";
import type { HistoryEntry, Tab } from "./core/types";
import { readChange } from "./lookAgainBar";
import { lookAgainOn, neverHosts } from "./lookAgain";

/** The tab the History page is shown in. */
export type HistoryViewer = Pick<Tab, "private" | "agent"> | null | undefined;

/** What each looked-up page found, by `barKey`: its unseen changes, or null for none. */
const found = signal<Record<string, BarChange | null>>({});
let round = 0;

const viewerMay = (v: HistoryViewer): boolean => !v || (!v.private && !v.agent);

/** Start again: forget what was looked up (the page is shown afresh, or a row was opened at its change). */
export function resetHistoryChanges(): void {
  round++;
  if (Object.keys(found.peek()).length) found.value = {};
}

/** Look up the unseen changes of the pages behind `rows` (the newest first), one local read each. Answers when all are in. */
export async function lookUpHistoryChanges(rows: readonly Pick<HistoryEntry, "url" | "by" | "profile">[], viewer: HistoryViewer): Promise<void> {
  if (!lookAgainOn.peek() || !viewerMay(viewer)) return;
  const r = round;
  const have = found.peek();
  const todo: HistoryLookup[] = historyLookups(rows, neverHosts.peek()).filter((p) => !(barKey(p.url, p.profile) in have));
  if (!todo.length) return;
  const got: Record<string, BarChange | null> = {};
  await Promise.all(todo.map((p) => readChange(p.url, p.profile).then((c) => { got[barKey(p.url, p.profile)] = c; }).catch(() => {})));
  if (r !== round || !lookAgainOn.peek()) return;
  found.value = { ...found.peek(), ...got };
}

/** A row's unseen changes, once looked up; undefined with none, while looking, or where none may be shown. */
export function historyChangeFor(row: Pick<HistoryEntry, "url" | "by" | "profile">, viewer: HistoryViewer): BarChange | undefined {
  if (!lookAgainOn.value || !viewerMay(viewer) || row.by !== "you") return undefined;
  // Read the never-store list here too, so a site put on it after the lookup loses its chip at once.
  const page = historyLookups([row], neverHosts.value, 1)[0];
  if (!page) return undefined;
  const c = found.value[barKey(page.url, page.profile)];
  return c && barCount(c) > 0 ? c : undefined;
}

/** Tests: start again. */
export function resetHistoryForTests(): void {
  resetHistoryChanges();
}
