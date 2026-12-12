// Look again (Labs) on the way back to a place (browse.html#look-again with sidebar.html#places, queue rows 7 and 12). Going back to
// a pinned tab's place ("Back to …" in its menu, the pin in its tile's corner, a press in Places) loads the page it was pinned on.
// When Look again kept an earlier reading of that page, this waits for the reading after that load (src/lookAgain.ts noteLoaded,
// the same reading every visit gets) and says what it found where the change chip stands: "Changed since you were here: 2
// passages" with Show changes, which marks the changed passages in the page and steps through them (src/lookAgainMarks.ts), or
// "Nothing changed since you were here on Tue.". "Back to where you were" on a place already open says the changes the page's
// reading already found, if the person has not looked at them yet.
//
// It only reads what Look again keeps; it keeps nothing more and never reads a page Look again may not keep (private and agent
// tabs, the never-store list, pages that look signed in). With the switch off, or with no earlier reading of the place, the return
// is the plain navigation it always was and nothing extra shows. Every run starts from the person's own press.
import { mayKeep, normalisePageUrl } from "./core/lookAgain";
import { baselineSince, quietState, type ReturnState } from "./core/lookAgainPlace";
import { changeNotes, lookAgainOn, neverHosts, nextRead, noteFor, placeReturn, snapshots } from "./lookAgain";
import { tabs } from "./state";
import { mini } from "./mini";

let seq = 0;
const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);

/**
 * Go back to a place in a tab: `go` loads the place's page (the Browser's own navigation), and once the page has been read the
 * return says whether it changed since the person was there. `went` settles with `go` unless the source changed before it could begin. `said` answers
 * what the return said, or null when it says nothing (switch off, no earlier reading, the page could not be read, or the person
 * went elsewhere first). `said` never rejects.
 */
export function returnToPlace(tabId: string, placeUrl: string, go: () => Promise<unknown>): { went: Promise<unknown>; said: Promise<ReturnState | null> } {
  const tab = tabOf(tabId);
  const url = normalisePageUrl(placeUrl);
  if (!tab || !url || !mayKeep({ ...tab, url: placeUrl }, lookAgainOn.peek(), neverHosts.peek())) {
    return { went: go(), said: Promise.resolve(null) };
  }
  const s = ++seq;
  const profile = tab.profile;
  const { account, workspace, project } = mini.context ?? {};
  const sameContext = () => mini.context?.account === account && mini.context?.workspace === workspace && mini.context?.project === project;
  const sourceUnchanged = () => {
    const current = tabOf(tabId);
    return sameContext() && current?.url === tab.url && current.profile === profile
      && !!current.private === !!tab.private && !!current.agent === !!tab.agent;
  };
  let going: Promise<unknown> | null = null;
  let settleWent: (p: Promise<unknown>) => void = () => {};
  const went = new Promise<unknown>((resolve, reject) => { settleWent = (p) => { p.then(resolve, reject); }; });
  const start = (): Promise<unknown> => {
    if (!going) {
      try { going = Promise.resolve(sourceUnchanged() ? go() : undefined); } catch (e) { going = Promise.reject(e); }
      settleWent(going);
    }
    return going;
  };
  const still = () => seq === s && sameContext() && lookAgainOn.peek() && normalisePageUrl(tabOf(tabId)?.url ?? "") === url;
  const said = (async (): Promise<ReturnState | null> => {
    // The earlier reading is looked up before the page loads, so the reading of this visit can't stand in for it.
    const before = await snapshots().read(url, profile).catch(() => undefined);
    if (!before || !sourceUnchanged()) { void start().catch(() => {}); return null; }
    const read = nextRead(tabId);
    try { await start(); } catch { return null; }
    const r = await read;
    if (!r.kept || r.url !== url || !still()) return null;
    const note = changeNotes.peek()[tabId];
    if (note && note.url === url && !note.seen) {
      placeReturn.value = { tabId, url, ...(profile ? { profile } : {}), since: note.since, state: "changed", seq: s };
      return "changed";
    }
    const after = await snapshots().read(url, profile).catch(() => undefined);
    if (!still()) return null;
    const state = quietState(after);
    placeReturn.value = { tabId, url, ...(profile ? { profile } : {}), since: baselineSince(before), state, seq: s };
    return state;
  })().catch(() => { void start().catch(() => {}); return null; });
  return { went, said };
}

/**
 * "Back to where you were" on a place that is already open (no load): say the changes the page's reading found, when the person
 * has not looked at them yet. Answers whether it said anything.
 */
export function noteAtPlace(tabId: string): boolean {
  const tab = tabOf(tabId);
  const note = tab ? noteFor(tab) : undefined;
  if (!tab || !note || note.seen || !mayKeep(tab, lookAgainOn.peek(), neverHosts.peek())) return false;
  placeReturn.value = { tabId, url: note.url, ...(note.profile ? { profile: note.profile } : {}), since: note.since, state: "changed", seq: ++seq };
  return true;
}
