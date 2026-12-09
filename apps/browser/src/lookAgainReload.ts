// Look again (Labs), in place of Reload (browse.html#look-again, BRW-03): on a page with a kept earlier reading, the Reload control
// reads "Look again" and ⌘R does the same. It reloads, waits for the page to be read again (src/lookAgain.ts noteLoaded), and then
// shows what changed since the person last looked: the diff panel opens and the changed passages are marked in the page. Opening
// the panel moves the baseline forward, as it does from the chip. With nothing to show it says so where the chip would be
// ("Nothing changed since 09:41."). It only ever starts from the person's own press; with the switch off, or on a page with
// nothing kept, the control is plain Reload and does what Reload always did. Option-click (Alt) on the control only reloads.
import { CHURN_VISITS, normalisePageUrl } from "./core/lookAgain";
import { markablePassages } from "./core/lookAgainMarks";
import { changeNotes, hasKeptReading, lookAgainOn, lookingAgain, nextRead, openChanges, snapshots, type LookingAgain } from "./lookAgain";
import { showMarks } from "./lookAgainMarks";
import { tabs } from "./state";

let seq = 0;
const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);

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
export async function lookAgain(tabId: string, reload: (tabId: string) => Promise<unknown>): Promise<boolean> {
  const tab = tabOf(tabId);
  const url = tab ? normalisePageUrl(tab.url) : null;
  if (!tab || !url || !hasKeptReading(tab)) return false;
  const before = await snapshots().read(url, tab.profile).catch(() => undefined);
  const since = before ? (before.pending && before.prev ? before.prev.seen : before.latest.seen) : Date.now();
  const s = ++seq;
  lookingAgain.value = { tabId, url, since, state: "reading", seq: s };
  const read = nextRead(tabId);
  try { await reload(tabId); }
  catch (e) { if (lookingAgain.peek()?.seq === s) lookingAgain.value = null; throw e; }
  const r = await read;
  if (!stillOurs(s, tabId, url) || r.url !== url) { if (lookingAgain.peek()?.seq === s) lookingAgain.value = null; return true; }
  const done = (state: LookingAgain["state"]) => { lookingAgain.value = { tabId, url, since, state, seq: s }; };
  if (!r.kept) { done("unread"); return true; }
  const note = changeNotes.peek()[tabId];
  if (note && note.url === url) {
    lookingAgain.value = null;
    openChanges(tabId);
    if (markablePassages(note.entries, 1).length) void showMarks(tabId);
    return true;
  }
  const after = await snapshots().read(url, tab.profile).catch(() => undefined);
  if (!stillOurs(s, tabId, url)) return true;
  done((after?.streak ?? 0) >= CHURN_VISITS ? "churn" : "same");
  return true;
}

/** What the Reload control and ⌘R do: Look again where the tab's page has a kept reading (unless `plain`), else Reload. */
export async function reloadOrLookAgain(tabId: string, reload: (tabId: string) => Promise<unknown>, plain = false): Promise<void> {
  if (!plain && (await lookAgain(tabId, reload))) return;
  await reload(tabId);
}

/** Put away what a finished Look again said. */
export function dismissLookAgain(tabId: string): void {
  const l = lookingAgain.peek();
  if (l && l.tabId === tabId && l.state !== "reading") lookingAgain.value = null;
}
