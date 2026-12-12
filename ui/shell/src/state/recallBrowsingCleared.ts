// Half-remembered, a browsing-data clear reaches the layout history (labs.recall; docs/design/mini-vision/command.html#recall:
// "To forget: this page's Forget button, or Settings › Privacy › Clear history for both"). Until this round, Delete browsing
// data took the visits out of the host's history but the layout record kept the sites, and with Keep titles too the page
// titles, that Browser panes showed in the same hours, so a search could still find "the page I had beside Notes" after the
// person had deleted that hour. Now the same clear takes every web address and page title out of the layouts kept in its range:
// a view whose kept params hold an http or https address, and any Browser view, keeps only its app and place, the way Forget
// this thing leaves it (state/recallForgetThing.ts). The layouts, their apps and their times stay; they are not browsing
// history. An agent-only clear takes out only what the Agent put on screen, at any time, as the host's agent-only clear does.
// Pure: the store (state/layoutRecallStore.ts `forgetBrowsedLayouts`) runs it once the host has answered the clear.
import type { RecallEntry, RecallRecord, RecallView } from "./layoutRecall";
import { BROWSER_APP } from "./labs";
import { isAgentApp } from "./recallWho";

/** What a browsing-data clear covered: from `since` (all time when absent) to `until`, or only what the Agent opened. */
export interface BrowsingCleared { since?: number; until: number; agentOnly?: boolean }

const WEB = /^https?:\/\//i;

/** Does this kept view hold something browsed: a web address in its params, or any kept site or title of a Browser view? */
export function browsedView(v: RecallView): boolean {
  if (Object.values(v.params ?? {}).some((x) => typeof x === "string" && WEB.test(x))) return true;
  return v.appId === BROWSER_APP && (!!v.title || Object.keys(v.params ?? {}).length > 0);
}

/** Did the entry stand at any moment inside the range? */
const inRange = (e: Pick<RecallEntry, "at" | "until">, c: BrowsingCleared): boolean =>
  e.at <= c.until && (c.since === undefined || e.until >= c.since);

/** Is this view one the clear takes out of entry `e`? */
function covered(v: RecallView, e: RecallEntry, c: BrowsingCleared): boolean {
  if (!browsedView(v)) return false;
  if (c.agentOnly) return !!v.by && isAgentApp(v.by);
  return inRange(e, c);
}

/** The view with its kept params and title taken out: its app, view, name and who stay (and its column or dock place). */
function bare<T extends RecallView>(v: T): T {
  const { params: _p, title: _t, ...rest } = v;
  return rest as T;
}

/**
 * The record with every browsed view the clear covers stripped to its app. `views` counts the panes stripped and `layouts`
 * the entries changed. The same record when nothing was covered.
 */
export function clearBrowsedIn(r: RecallRecord, c: BrowsingCleared): { record: RecallRecord; views: number; layouts: number } {
  let views = 0;
  let layouts = 0;
  const entries = r.entries.map((e) => {
    let hit = 0;
    const strip = <T extends RecallView>(v: T): T => {
      if (!covered(v, e, c)) return v;
      hit++;
      return bare(v);
    };
    const panes = e.panes.map(strip);
    const dock = e.dock ? strip(e.dock) : undefined;
    if (!hit) return e;
    views += hit;
    layouts++;
    return { ...e, panes, ...(dock ? { dock } : {}) };
  });
  return views ? { record: { entries }, views, layouts } : { record: r, views: 0, layouts: 0 };
}

/**
 * The browsed views still on screen that the clear covers, so the layout standing now is noted without them until a layout
 * without them has stood (the clear always runs up to now; an agent-only one covers only what the Agent put there).
 */
export function browsedOnScreen(e: RecallEntry | null, c: BrowsingCleared): RecallView[] {
  if (!e) return [];
  const now: RecallEntry = { ...e, at: c.until, until: c.until };
  return [...e.panes, ...(e.dock ? [e.dock] : [])].filter((v) => covered(v, now, c));
}

/** Said under the clear's own count: "Took 3 pages out of your layout history." Empty when none was kept. */
export function browsedClearedLine(views: number): string {
  if (!Number.isFinite(views) || views <= 0) return "";
  return `Took ${views} ${views === 1 ? "page" : "pages"} out of your layout history. Those layouts keep only the apps.`;
}

/** The Privacy page's word on what Delete browsing data also covers, while Half-remembered is on. */
export const BROWSED_CLEAR_NOTE = "Your layout history keeps the apps and times, but the sites and page titles it kept in that range go too.";
