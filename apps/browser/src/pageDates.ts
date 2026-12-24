// "Add dates from this page": the live half (the page script is core/pageDatesScript.ts, the rules core/pageDates.ts). The page is
// read when the person asks, and what was found goes to whichever app takes `pick.dates` (docs/CONTRACT.md § 3.8), where they tick
// the days they want. Nothing is stored here, and nothing is added by sending it.
//
// This is a place the Browser sends tab data out (docs/design/cross-app-flow.md), so it follows the rule of every other exit: a
// private tab is refused before anything of it is read, and a page that changed while it was being read is not handed over. It is
// offered only while Schedule is installed and on, learned from the same list of actions every app can read.
import { signal } from "@preact/signals";
import { hasDates, readPageDates, type PageDates } from "./core/pageDates";
import { pageDatesScript } from "./core/pageDatesScript";
import { shareData, urlLooksSecret } from "./core/share";
import { isWebUrl } from "./core/url";
import { returnsEvalValues } from "./engines/model";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged } from "./integrations";
import { quietToast } from "./live";
import { isVisible, mini } from "./mini";
import { evalIn, type PageInfo } from "./pages";
import { tabs } from "./state";

const SCHEDULE_APP = "dev.mini.schedule";
const PRIVATE = "Private pages are not shared with other apps.";

// ---------------------------------------------------------------- is Schedule here?

const TRIPS_APP = "dev.mini.trips";
const schedule = signal<{ workspace?: string; here: boolean; trips?: boolean }>({ here: false });
const FRESH_MS = 30_000;
let asked: { at: number; workspace?: string } | undefined;
const workspaceNow = (): string | undefined => mini.context?.workspace;

/** Look for Schedule, and for Trips (pageBooking.ts), in the list of actions; absent and turned off look the same. Never throws. */
export async function lookForSchedule(maxAge = FRESH_MS): Promise<void> {
  const workspace = workspaceNow();
  if (asked && asked.workspace === workspace && Date.now() - asked.at < maxAge) return;
  const mine = { at: Date.now(), workspace };
  asked = mine;
  try {
    const all: unknown = await mini.actions.list({ apps: [SCHEDULE_APP, TRIPS_APP] });
    const has = (app: string): boolean => Array.isArray(all) && all.some((a) => (a as { appId?: unknown } | null)?.appId === app);
    if (mine === asked) schedule.value = { workspace, here: has(SCHEDULE_APP), trips: has(TRIPS_APP) };
  } catch { if (mine === asked) asked = undefined; }
}

/** Know about Schedule before a menu opens: a moment after start, on a workspace change, and when the Browser comes back into view. */
export function startPageDates(): void {
  mini.on("context", () => { void lookForSchedule(); });
  mini.on("visibility", (visible: boolean) => { if (visible) void lookForSchedule(5_000); });
  setTimeout(() => { if (isVisible()) void lookForSchedule(); }, 3000);
}

type Tab = { url: string; agent?: boolean; private?: boolean } | null | undefined;
type Engine = Parameters<typeof returnsEvalValues>[0];
/** A web page of the person's own that is open and whose engine answers scripts. */
const canRead = (tab: Tab, page: PageInfo | undefined, engine: Engine): boolean =>
  !!tab && !tab.agent && !tab.private && isWebUrl(tab.url) && schedule.value.workspace === workspaceNow() && !(page?.failed || page?.elsewhere || page?.askEngine || page?.starting) && returnsEvalValues(engine);
/** Whether the menu offers it. */
export const canTakeDates = (tab: Tab, page: PageInfo | undefined, engine: Engine): boolean => schedule.value.here && canRead(tab, page, engine);
/** The same for a booking, which Trips takes (pageBooking.ts). */
export const canTakeBooking = (tab: Tab, page: PageInfo | undefined, engine: Engine): boolean => !!schedule.value.trips && canRead(tab, page, engine);

// ---------------------------------------------------------------- read it and hand it over

/** A page that takes longer than this to answer will not. */
const ANSWER_MS = 15_000;
const bare = (url: string): string => url.replace(/#.*$/, "");

/** What goes to Schedule: exactly these fields. An address that looks like it carries a secret goes without its query. */
export function datesToSend(page: { url: string; title: string }, d: PageDates) {
  const url = urlLooksSecret(page.url) ? page.url.replace(/[?#].*$/, "") : bare(page.url);
  return {
    title: page.title.slice(0, 200), url, events: d.events.map((e) => (e.url && urlLooksSecret(e.url) ? { ...e, url: e.url.replace(/[?#].*$/, "") } : e)), lines: d.lines, ...(d.lang ? { lang: d.lang } : {}), ...(d.written ? { written: d.written } : {}),
    back: { view: "main", params: { url } },
  };
}

let reading = false;
export async function addPageDates(tabId: string): Promise<void> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || tab.agent || reading) return;
  if (tab.private) { quietToast(PRIVATE); return; }
  const source = capturePageActionSource(tabId), page = shareData(tab);
  if (!source || !page) return;
  if (source.loading) { quietToast("Wait for this page to finish loading, then try again."); return; }
  reading = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const slow = new Promise<null>((r) => { timer = setTimeout(() => r(null), ANSWER_MS); });
    const raw = await Promise.race([evalIn<unknown>(tabId, pageDatesScript()).catch(() => null), slow]);
    if (!isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return; }
    const found = readPageDates(raw);
    if (!found) { quietToast("Mini couldn’t read this page. Try again in a moment."); return; }
    if (bare(found.url) !== bare(source.url)) { quietToast(pageActionChanged); return; }
    if (!hasDates(found)) { quietToast("No dates were found on this page."); return; }
    const sent = await mini.intents.send({ intent: "pick.dates", data: datesToSend({ url: page.url, title: page.title ?? "" }, found) });
    if (sent.ok || sent.status === "cancelled") return;
    quietToast(sent.status === "none" ? "Add Schedule from the Library to keep dates from a page." : "Mini couldn’t open Schedule. Try again.");
  } catch { quietToast("Mini couldn’t open Schedule. Try again."); }
  finally { clearTimeout(timer); reading = false; }
}
