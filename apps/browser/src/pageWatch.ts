// The Browser's half of "Tell me when this page changes": Recipes keeps the watch and its schedule and, at each check, opens the
// page in a tab of the check's own (browser.navigate.v1) and asks for a comparison (browser.page.compare.v1 with `watch`). This
// reads the page, judges it (core/pageWatch.ts), keeps the text under the watch's id, tells the person and closes the tab.
//
// The tab is an agent tab, so it has the agent's own site data: a page behind the person's sign-in shows what a visitor sees.
// `watch` is not in the action's schema, so an agent can't send it (the host refuses what a schema does not name).
import { MiniApiError } from "@mini/sdk";
import { askStatusScript, isWatchTab, judge, MAX_WATCH_TEXT, plain, problemOf, readAsk, readKept, readStatusScript, WATCH_RUN, type WatchKept, type WatchPage } from "./core/pageWatch";
import { readScript } from "./core/scripts";
import { assertNotBlocked, ensureLive, mustBeDriving, pickTab } from "./agentGuard";
import { mini } from "./mini";
import { evalIn, pages } from "./pages";
import { tabs, uid } from "./state";
import { closeTab } from "./tabActions";
import { APP_ID } from "./widgets";

const KEY = "page-watch:";
/** What a watch kept is let go of after this long without a check (its routine is gone, or was off all that time). */
const FORGET_MS = 60 * 86_400_000;
/** How a page that fills itself in after it loaded is waited for: until two readings are as long as each other. */
export const settleTuning = { everyMs: 700, tries: 8 };

export const watchRunId = (watchId: string): string => `${WATCH_RUN}${watchId}`;

/** Close the tabs earlier checks of this watch left open. One the person took over or is looking at stays. */
export async function closeWatchTabs(watchId: string): Promise<void> {
  const run = watchRunId(watchId);
  for (const t of tabs.peek().tabs) {
    if (isWatchTab(t) && t.run?.id === run && t.control !== "person" && tabs.peek().activeId !== t.id) await closeTab(t.id);
  }
}

const READ = `(function(){var r=${readScript(MAX_WATCH_TEXT)};r.links=[];r.status=0;
try{r.status=performance.getEntriesByType('navigation')[0].responseStatus||0;}catch(e){}
r.signIn=!!document.querySelector('input[type=password]');return r;})()`;

async function readPage(tabId: string): Promise<WatchPage> {
  let last = -1;
  for (let i = 0; ; i++) {
    const r = await evalIn<Partial<WatchPage> | null>(tabId, READ);
    const page: WatchPage = {
      url: typeof r?.url === "string" ? r.url : "", title: typeof r?.title === "string" ? r.title : "", text: typeof r?.text === "string" ? r.text : "",
      ...(typeof r?.status === "number" && r.status > 0 ? { status: r.status } : {}), ...(r?.signIn === true ? { signIn: true } : {}),
    };
    if ((page.text.length === last && last > 0) || i >= settleTuning.tries) return page;
    last = page.text.length;
    await new Promise((resolve) => setTimeout(resolve, settleTuning.everyMs));
  }
}

/** What the site answers for this page, when the engine did not say. Undefined when it can't be known. */
async function askStatus(tabId: string): Promise<number | undefined> {
  try {
    await evalIn(tabId, askStatusScript);
    for (let i = 0; i < 12; i++) {
      const n = await evalIn<unknown>(tabId, readStatusScript);
      if (typeof n !== "number" || n === 0) return undefined;
      if (n > 0) return n;
      await new Promise((resolve) => setTimeout(resolve, settleTuning.everyMs / 2));
    }
  } catch { /* not known */ }
  return undefined;
}

const saved = (key: string, expected: unknown, value: WatchKept) => mini.cap<{ swapped: boolean }>("storage.kv", "compareExchange", {
  key, expected: expected == null ? { present: false } : { present: true, value: expected }, replacement: { present: true, value: { ...value, revision: uid("watch") } },
});

/** Let go of pages kept for watches that have not been checked for a long time. Never fails a check. */
async function forgetOld(now: number): Promise<void> {
  try {
    for (const key of await mini.kv.list(`${KEY}w-`)) {
      const kept = readKept(await mini.kv.get<unknown>(key));
      if (kept && now - kept.watch.at > FORGET_MS) await mini.kv.delete(key);
    }
  } catch { /* the next first look tries again */ }
}

export interface WatchInput { tabId?: string; runId?: string; watch?: unknown }

/** One look for a watch. `watch.end` only closes the check's tab; `watch.forget` also lets go of what was kept. */
export async function watchPage(watchId: string, input: WatchInput) {
  const key = KEY + watchId;
  const order = input.watch as { end?: unknown; forget?: unknown };
  if (order.end === true || order.forget === true) {
    await closeWatchTabs(watchId);
    if (order.forget === true) await mini.kv.delete(key);
    return { watch: { verdict: "ended" as const } };
  }
  const ask = readAsk(input.watch);
  if (!ask) throw new MiniApiError("invalid_input", "watch must say what to look for.");
  const tab = await pickTab(input);
  if (tab.private || !isWatchTab(tab) || tab.run?.id !== watchRunId(watchId)) throw new MiniApiError("forbidden", "A page is watched only in the check's own tab, never in a private one.");
  let again = false;
  try {
    mustBeDriving(tab);
    assertNotBlocked(tab);
    await ensureLive(tab);
    if (pages.value[tab.id]?.failed) return { watch: { problem: "failed" as const } };
    const page = await readPage(tab.id);
    const stored = await mini.kv.get<unknown>(key);
    const kept = readKept(stored), now = Date.now();
    const unusable = () => {
      const problem = problemOf(page, kept?.url ?? (ask.from || tab.url), !kept);
      return problem && { watch: { problem, ...(page.status !== undefined ? { status: page.status } : {}) } };
    };
    const early = unusable();
    if (early) return early;
    const verdict = judge(kept, page, ask, now);
    // Before anything is taken for a change, or kept to compare with: is this the page at all?
    if (!verdict.asBefore && page.status === undefined) {
      page.status = await askStatus(tab.id);
      const late = unusable();
      if (late) return late;
    }
    // Another check wrote meanwhile (Check now beside the scheduled one): that one counts, and nothing is told twice.
    if (!(await saved(key, stored, verdict.keep)).swapped) return { watch: { verdict: "same" as const } };
    if (verdict.verdict === "first") await forgetOld(now);
    again = verdict.verdict === "maybe";
    const title = ask.title || plain(page.title, 80) || page.url;
    if (verdict.verdict === "found" && ask.notify) {
      await mini.cap("notify", "toast", { text: plain(`${title}: ${verdict.line}`, 300), action: "Open the page", view: { appId: APP_ID, viewId: "main", params: { url: page.url, reload: true } }, deliver: true }).catch(() => undefined);
    }
    return {
      watch: {
        verdict: verdict.verdict, ...(verdict.line ? { line: verdict.line } : {}), ...(verdict.present === undefined ? {} : { present: verdict.present }),
        ...(page.signIn ? { signIn: true } : {}), ...(page.text.length >= MAX_WATCH_TEXT ? { long: true } : {}),
      },
    };
  } finally {
    if (!again) await closeWatchTabs(watchId).catch(() => undefined);
  }
}
