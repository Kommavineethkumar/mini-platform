// Look again (Labs) in the address bar (browse.html#look-again, BRW-01): the runtime. While the address field's suggestions are
// open, each row that stands for a page gets one local read of what Look again keeps for it (src/lookAgain.ts `snapshots`), in
// the profile of the tab the field belongs to; a page whose reading holds changes the person has not looked at wears "2 changes
// since Tue" (core/lookAgainBar.ts), and a row for an open tab wears that tab's own unseen change note. Enter or a click on such a
// row opens the page at the change (src/lookAgainReload.ts `openAtChange`, or `showTabChanges` for an open tab).
//
// Nothing is read for a private or Agent tab, with the switch off, or for an address Look again may not keep (the never-store
// list, account and sign-in addresses). Nothing is fetched and nothing leaves the device: the count is what Mini already read.
// What was looked up is dropped each time the field gains focus, so a list never shows a count from before the last look.
import { signal } from "@preact/signals";
import { mayKeep, normalisePageUrl, pendingChanges, snapshotKey } from "./core/lookAgain";
import { BAR_LOOKUPS, barKey, type BarChange } from "./core/lookAgainBar";
import { markablePassages } from "./core/lookAgainMarks";
import type { Tab } from "./core/types";
import { lookAgainOn, neverHosts, noteFor, openChanges, snapshots } from "./lookAgain";
import { showMarks } from "./lookAgainMarks";
import { tabs } from "./state";

type FieldTab = Pick<Tab, "id" | "url" | "private" | "agent" | "profile"> | null | undefined;

/** What each looked-up row found, by `barKey`: the unseen changes, or null for none. Emptied on each focus. */
const found = signal<Record<string, BarChange | null>>({});
/** Lookups under way this round. */
let asking = new Set<string>();
/** Each round of the field (a focus) gets a number, so a late answer from an earlier round is dropped. */
let round = 0;
/** The diff of a reading, kept by page and versions so a keystroke that shows the same row again does not diff it again. */
const memo = new Map<string, BarChange | null>();
const MEMO_MAX = 200;

/** May the field's tab show change counts at all: the switch on, a tab that is neither private nor the Agent's. */
const fieldMay = (tab: FieldTab): tab is NonNullable<FieldTab> => !!tab && !tab.private && !tab.agent;

/** The address a row is looked up under, or null when Look again may not keep it. */
function keptAddress(raw: string): string | null {
  const url = normalisePageUrl(raw);
  return url && mayKeep({ url }, true, neverHosts.peek()) ? url : null;
}

/** Start a new round: forget what was looked up (the field gained focus). */
export function resetBarChanges(): void {
  round++;
  asking = new Set();
  if (Object.keys(found.peek()).length) found.value = {};
}

/** Look up the unseen changes of up to BAR_LOOKUPS rows' pages, in the field tab's profile. Each is one local read. */
export function lookUpBarChanges(urls: readonly string[], tab: FieldTab): void {
  if (!lookAgainOn.peek() || !fieldMay(tab)) return;
  const r = round, ask = asking, profile = tab.profile;
  for (const raw of urls.slice(0, BAR_LOOKUPS)) {
    const url = keptAddress(raw);
    if (!url) continue;
    const k = barKey(url, profile);
    if (k in found.peek() || ask.has(k)) continue;
    ask.add(k);
    void snapshots().read(url, profile).then((s) => {
      let c: BarChange | null = null;
      if (s) {
        const mk = `${snapshotKey(url, profile)}:${s.latest.at}:${s.prev?.seen ?? 0}:${s.pending ? 1 : 0}:${s.streak ?? 0}`;
        const hit = memo.get(mk);
        if (hit !== undefined) c = hit;
        else {
          const p = pendingChanges(s);
          c = p ? { since: p.since, added: p.added, removed: p.removed, changed: p.changed } : null;
          if (memo.size >= MEMO_MAX) {
            const oldest = memo.keys().next().value;
            if (oldest !== undefined) memo.delete(oldest);
          }
          memo.set(mk, c);
        }
      }
      if (r !== round || !lookAgainOn.peek()) return;
      found.value = { ...found.peek(), [k]: c };
    }).catch(() => {}).finally(() => ask.delete(k));
  }
}

/** A page row's unseen changes, once looked up; undefined with none, while looking, or where none may be shown. */
export function barChangeFor(rowUrl: string, tab: FieldTab): BarChange | undefined {
  if (!lookAgainOn.value || !fieldMay(tab)) return undefined;
  const url = normalisePageUrl(rowUrl);
  if (!url || !mayKeep({ url }, true, neverHosts.value)) return undefined;
  return found.value[barKey(url, tab.profile)] ?? undefined;
}

/** An open tab's row: the change note its page has that the person has not looked at yet. */
export function tabChangeFor(tabId: string | undefined, field: FieldTab): BarChange | undefined {
  if (!tabId || !lookAgainOn.value || !fieldMay(field)) return undefined;
  const t = tabs.value.tabs.find((x) => x.id === tabId);
  if (!t || t.private || t.agent) return undefined;
  const n = noteFor(t);
  return n && !n.seen ? { since: n.since, added: n.added, removed: n.removed, changed: n.changed } : undefined;
}

/** After switching to an open tab from its row: open its diff and mark the changes, as Look again does. Answers whether it did. */
export function showTabChanges(tabId: string): boolean {
  const t = tabs.peek().tabs.find((x) => x.id === tabId);
  const n = t ? noteFor(t) : undefined;
  if (!t || !n || n.seen) return false;
  openChanges(tabId);
  if (markablePassages(n.entries, 1).length) void showMarks(tabId);
  return true;
}

/** Tests: start again. */
export function resetBarForTests(): void {
  resetBarChanges();
  memo.clear();
}
