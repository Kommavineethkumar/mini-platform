// Look again (Labs), in place of Reload (browse.html#look-again, BRW-03): on a page with a kept earlier reading, the Reload control
// reads "Look again" and ⌘R does the same. It reloads, waits for the page to be read again (src/lookAgain.ts noteLoaded), and then
// shows what changed since the person last looked: the diff panel opens and the changed passages are marked in the page. Opening
// the panel moves the baseline forward, as it does from the chip. With nothing to show it says so where the chip would be
// ("Nothing changed since 09:41."). It only ever starts from the person's own press; with the switch off, or on a page with
// nothing kept, the control is plain Reload and does what Reload always did. Option-click (Alt) on the control only reloads.
import { CHURN_VISITS, mayKeep, normalisePageUrl } from "./core/lookAgain";
import { hasStops } from "./core/lookAgainGaps";
import { baselineSince } from "./core/lookAgainPlace";
import { changeNotes, hasKeptReading, lookAgainOffRevision, lookAgainOn, lookingAgain, neverHosts, nextRead, openChanges, snapshots, type LookingAgain, type ReadResult } from "./lookAgain";
import { showMarks } from "./lookAgainMarks";
import { tabs } from "./state";
import { mini } from "./mini";

let seq = 0;
const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);
export type PageForLookAgain = (tabId: string) => {
  wvId?: string; loading: boolean; loadStart?: number; loadCompletion?: number;
} | undefined;

const sameDocument = (a: ReturnType<PageForLookAgain>, b: ReturnType<PageForLookAgain>) =>
  !!a === !!b && a?.wvId === b?.wvId && a?.loading === b?.loading &&
  a?.loadStart === b?.loadStart && a?.loadCompletion === b?.loadCompletion;

/** Still the same Look again, on the same page, with the switch on. */
const stillOurs = (s: number, tabId: string, url: string) => {
  const l = lookingAgain.peek();
  const tab = tabOf(tabId);
  return !!l && l.seq === s && !!tab && normalisePageUrl(tab.url) === url && lookAgainOn.peek();
};

/**
 * Look again on a tab: `reload` it (the Browser's own Reload), then show what changed since the person last looked. Answers false,
 * without reloading, when the tab's page has no kept reading or the switch is off (the caller reloads as usual then). A reload that
 * fails rejects, as Reload would, and leaves nothing behind.
 */
export async function lookAgain(tabId: string, reload: (tabId: string) => Promise<unknown>, pageFor?: PageForLookAgain): Promise<boolean> {
  const tab = tabOf(tabId);
  const url = tab ? normalisePageUrl(tab.url) : null;
  if (!tab || !url || !hasKeptReading(tab)) return false;
  const page = pageFor?.(tabId);
  const revision = lookAgainOffRevision();
  const { account, workspace, project } = mini.context ?? {};
  const before = await snapshots().read(url, tab.profile).catch(() => undefined);
  const current = tabOf(tabId);
  // This press was for the original page and workspace. Do not fall back to reloading a replacement.
  if (!current || current.private || current.agent || current.profile !== tab.profile || normalisePageUrl(current.url) !== url
    || !sameDocument(page, pageFor?.(tabId))
    || mini.context?.account !== account || mini.context?.workspace !== workspace || mini.context?.project !== project) return true;
  // Keep the person's reload of this destination, but not a comparison whose baseline was retired.
  if (!lookAgainOn.peek() || revision !== lookAgainOffRevision()) {
    await reload(tabId);
    return true;
  }
  const since = before ? (before.pending && before.prev ? before.prev.seen : before.latest.seen) : Date.now();
  const s = ++seq;
  lookingAgain.value = { tabId, url, since, state: "reading", seq: s };
  const read = nextRead(tabId);
  try { await reload(tabId); }
  catch (e) { if (lookingAgain.peek()?.seq === s) lookingAgain.value = null; throw e; }
  await showWhatChanged(s, tabId, url, since, tab.profile, await read);
  return true;
}

/** After the reading of a Look again's load: open the diff and mark the changes, or say why there is nothing to show. */
async function showWhatChanged(s: number, tabId: string, url: string, since: number, profile: string | undefined, r: ReadResult): Promise<void> {
  if (!stillOurs(s, tabId, url) || r.url !== url) { if (lookingAgain.peek()?.seq === s) lookingAgain.value = null; return; }
  const done = (state: LookingAgain["state"]) => { lookingAgain.value = { tabId, url, since, state, seq: s }; };
  // A page whose own response now says no copy may be kept had what Mini kept of it forgotten as it loaded (src/lookAgain.ts): say so.
  if (!r.kept) { done(r.sealed ? "sealed" : "unread"); return; }
  const note = changeNotes.peek()[tabId];
  if (note && note.url === url) {
    lookingAgain.value = null;
    openChanges(tabId);
    if (hasStops(note.entries, note.gaps)) void showMarks(tabId);
    return;
  }
  const after = await snapshots().read(url, profile).catch(() => undefined);
  if (!stillOurs(s, tabId, url)) return;
  done((after?.streak ?? 0) >= CHURN_VISITS ? "churn" : "same");
}

const pendingOpenAtChange = new Map<string, symbol>();

/**
 * Open a page at the change (Look again in the address bar, src/lookAgainBar.ts): `go` loads `target` in the tab (the Browser's
 * own navigation), and once the page has been read the diff opens and the changes are marked, as after a Look again; with nothing
 * to show it says so where the chip would be. With the switch off, a tab or page Look again may not keep, or no earlier reading of
 * the page, it is only `go`. Rejects as `go` would.
 */
export async function openAtChange(tabId: string, target: string, go: () => Promise<unknown>): Promise<void> {
  const tab = tabOf(tabId);
  const url = normalisePageUrl(target);
  if (!tab || !url || !mayKeep({ ...tab, url }, lookAgainOn.peek(), neverHosts.peek())) {
    pendingOpenAtChange.delete(tabId);
    await go();
    return;
  }
  const attempt = Symbol();
  pendingOpenAtChange.set(tabId, attempt);
  const { account, workspace, project } = mini.context ?? {};
  const before = await snapshots().read(url, tab.profile).catch(() => undefined);
  // A more recent destination may still be reading; matching the old source URL alone is not enough.
  if (pendingOpenAtChange.get(tabId) !== attempt) return;
  pendingOpenAtChange.delete(tabId);
  const current = tabOf(tabId);
  // The address-bar selection belonged to the original page and workspace, even if there is nothing to compare.
  if (!current || current.url !== tab.url || current.private || current.agent || current.profile !== tab.profile
    || mini.context?.account !== account || mini.context?.workspace !== workspace || mini.context?.project !== project) return;
  if (!before) { await go(); return; }
  const since = baselineSince(before);
  const s = ++seq;
  lookingAgain.value = { tabId, url, since, state: "reading", seq: s };
  const read = nextRead(tabId);
  try { await go(); }
  catch (e) { if (lookingAgain.peek()?.seq === s) lookingAgain.value = null; throw e; }
  await showWhatChanged(s, tabId, url, since, tab.profile, await read);
}

/**
 * Open a page at the change in a new tab (Look again on the History page, src/lookAgainHistory.ts): `open` opens `target` in a new
 * tab in `profile` (the Browser's own openTab) and answers its id; once the page has been read the diff opens and the changes are
 * marked, as after a Look again. With the switch off, a page Look again may not keep, no earlier reading in that profile, or a new
 * tab that is private, the Agent's or in another profile, it is only `open`. Answers the new tab's id; rejects as `open` would.
 */
export async function openNewTabAtChange(target: string, profile: string | undefined, open: () => Promise<string>): Promise<string> {
  const url = normalisePageUrl(target);
  if (!url || !mayKeep({ url }, lookAgainOn.peek(), neverHosts.peek())) return open();
  const before = await snapshots().read(url, profile).catch(() => undefined);
  if (!before) return open();
  const since = baselineSince(before);
  const tabId = await open();
  const tab = tabOf(tabId);
  if (!tab || tab.private || tab.agent || (tab.profile ?? "") !== (profile ?? "") || normalisePageUrl(tab.url) !== url) return tabId;
  const s = ++seq;
  lookingAgain.value = { tabId, url, since, state: "reading", seq: s };
  // A page read already (a quick load) has its note now; otherwise wait for the reading of the tab's first load.
  const note = changeNotes.peek()[tabId];
  const read = note && note.url === url && !note.seen ? { url, kept: true } : await nextRead(tabId, undefined, true);
  await showWhatChanged(s, tabId, url, since, profile, read);
  return tabId;
}

/** What the Reload control and ⌘R do: Look again where the tab's page has a kept reading (unless `plain`), else Reload. */
export async function reloadOrLookAgain(tabId: string, reload: (tabId: string) => Promise<unknown>, plain = false, pageFor?: PageForLookAgain): Promise<void> {
  if (!plain && (await lookAgain(tabId, reload, pageFor))) return;
  await reload(tabId);
}

/** Put away what a finished Look again said. */
export function dismissLookAgain(tabId: string): void {
  const l = lookingAgain.peek();
  if (l && l.tabId === tabId && l.state !== "reading") lookingAgain.value = null;
}
