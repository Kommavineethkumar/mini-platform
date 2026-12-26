// "Look for … in your other workspaces" (labs.pagesacross; docs/design/pages-across-workspaces.md): asks the Browser of each of the
// person's other workspaces for its open tabs, bookmarks and history, with that workspace's own address, and checks a found page
// again before it opens. Only the press on that row starts it: the palette's own search stays in the workspace in front (P8,
// crossSearch.ts), and so does its check, which still refuses a hit from anywhere else.
//
// Left out before anything is matched: private tabs, bookmarks made in a private tab, the Agent's tabs and the pages it visited.
import * as MINI from "@mini/types/appIds";
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import { pageUrl } from "@mini/types/pageAddress";
import {
  checkHit, CROSS_MIN_CHARS, dedupe, hitsFromBookmarks, hitsFromHistory, hitsFromTabs, SEARCH_SOURCE_TIMEOUT_MS, type CheckedHit, type CrossHit,
} from "./crossSearch";

const BROWSER_APP = MINI.browser; // not from labs.ts, which starts the store
export const TABS_READ = "browser.tabs.list.v1", BOOKMARKS_READ = "browser.bookmarks.list.v1", HISTORY_READ = "browser.history.search.v1";
/** Rows of one workspace, and how many visits are asked for (the Agent's own are dropped here). */
export const ELSEWHERE_MAX = 8;
const HISTORY_ASKED = 60, PER_KIND = 20;

/** Another workspace of the person's whose Browser is asked. `actions`: what that Browser offers there. */
export interface LookIn { context: Context; label: string; actions: readonly ActionInfo[] }
/** `profile`: the browser profile a page was visited in, when it was a project's. */
export interface PageHit extends CrossHit { kind: "tab" | "bookmark" | "history"; workspace: string; url: string; profile?: string }
/** What one workspace answered. `missed`: something there did not answer in time, so there may be more. */
export interface FoundThere { context: Context; label: string; hits: PageHit[]; missed: boolean }

type Invoke = (r: InvokeRequest) => Promise<InvokeResponse>;
type Row = Record<string, unknown>;
const rows = (out: unknown, key: string): Row[] => {
  const list = (out as Row | null | undefined)?.[key];
  return Array.isArray(list) ? list.filter((x): x is Row => !!x && typeof x === "object") : [];
};

async function ask(there: LookIn, invoke: Invoke, id: string, input: Record<string, unknown>): Promise<unknown> {
  // Read-only, and of the Browser itself: nothing else is called because a person looked for a page.
  if (!there.actions.some((a) => a.id === id && a.appId === BROWSER_APP && a.sideEffect === "none")) throw new Error(`${id} is not offered there`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("late")), SEARCH_SOURCE_TIMEOUT_MS); });
    const r = await Promise.race([invoke({ action: id, input, context: there.context }), late]);
    if (r.status !== "ok") throw new Error(`${id} did not answer`);
    return r.output;
  } finally { clearTimeout(timer); }
}

/** One workspace's pages for `q`: open tabs, then bookmarks, then visits, each address once. Never rejects. */
export async function lookIn(there: LookIn, q: string, invoke: Invoke): Promise<FoundThere> {
  const { context, label } = there, query = q.trim();
  let missed = false;
  const read = (id: string, input: Record<string, unknown>) => ask(there, invoke, id, input).catch(() => { missed = true; return undefined; });
  if (query.length < CROSS_MIN_CHARS) return { context, label, hits: [], missed };
  const [tabsOut, marksOut, visitsOut] = await Promise.all([read(TABS_READ, {}), read(BOOKMARKS_READ, {}), read(HISTORY_READ, { q: query, limit: HISTORY_ASKED })]);
  const tabs = rows(tabsOut, "tabs").filter((t) => t.private !== true && t.agent !== true);
  const bookmarks = rows(marksOut, "bookmarks").filter((b) => b.private !== true);
  const entries = rows(visitsOut, "entries").filter((v) => v.by !== "agent");
  const web = (h: CrossHit) => !!pageUrl(h.url);
  const marks = hitsFromBookmarks({ bookmarks }, query, BROWSER_APP, PER_KIND).filter(web);
  const kept = new Set(marks.map((h) => h.url));
  const visits = hitsFromHistory({ entries }, query, BROWSER_APP, PER_KIND).filter((h) => web(h) && !kept.has(h.url)).map((h) => {
    const profile = entries.find((v) => v.url === h.url)?.profile;
    return typeof profile === "string" && profile ? { ...h, profile } : h;
  });
  const found = dedupe([...hitsFromTabs({ tabs }, query, BROWSER_APP, PER_KIND).filter(web), ...marks, ...visits]);
  return { context, label, hits: found.slice(0, ELSEWHERE_MAX).map((h) => ({ ...h, workspace: context.workspace }) as PageHit), missed };
}

/** Every one of these workspaces, in their order. */
export const lookElsewhere = (places: readonly LookIn[], q: string, invoke: Invoke): Promise<FoundThere[]> => Promise.all(places.map((p) => lookIn(p, q, invoke)));

/** The view params that show a visit in the profile it was made in, or a bookmark as its own workspace opens one. */
const pageParams = (h: PageHit): Record<string, unknown> => (h.kind === "history" ? { url: h.url, historyProfile: h.profile ?? null } : { url: h.url });

/**
 * Before a page found this way opens in its own workspace. `there` is that workspace as the person has it now, or undefined when it
 * is no longer theirs or has no Browser. A tab goes through the search's own check, asked of that workspace, so one that was closed
 * says so and nothing else opens.
 */
export async function checkElsewhere(h: PageHit, there: LookIn | undefined, invoke: Invoke): Promise<CheckedHit> {
  if (!there || there.context.workspace !== h.workspace || h.appId !== BROWSER_APP) return { ok: false, message: "Mini can't open that workspace's pages any more." };
  if (h.kind === "tab") return checkHit(h, { actions: there.actions, invoke, context: () => there.context, installed: (id) => id === BROWSER_APP });
  return pageUrl(h.url) ? { ok: true, target: { appId: BROWSER_APP, params: pageParams(h) } } : { ok: false, message: "Mini can't open that result." };
}

/** The address "Open here" uses, cleaned of sign-ins, or null when the page has to stay: an open tab, or a visit in a project's profile. */
export const addressForHere = (h: PageHit): string | null => (h.kind === "tab" || h.profile ? null : pageUrl(h.url) ?? null);
