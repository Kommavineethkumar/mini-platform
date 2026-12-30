// browser.search.v1: the agent's tab goes to the results page of the engine the person chose in Settings, and the results
// come back as a short list. It composes navigateAction, so tab reuse, org policy, link checks and kin behave as for navigate.
// Everything read from the page is a third party's text: it is scanned and marked untrusted, and never put in a hint or error.
import { MiniApiError } from "@mini/sdk";
import { INVISIBLE, scanAll, untrustedEnvelope } from "./core/injection";
import { classifyFailure, parseResults, spaceOutControls, type RawSearchPage, type SearchFailure, type SearchResult } from "./core/searchResults";
import { searchScript } from "./core/scripts";
import { hostOf, searchName, searchUrl } from "./core/url";
import { evalIn } from "./pages";
import { searchChoice, tabs } from "./state";
import { assertNotStopped } from "./agentGuard";
import { takeNotes } from "./agentNotes";

type NavigateInput = { url?: string; newTab?: boolean; tabId?: string; runId?: string };
type Navigate = (input: NavigateInput) => Promise<{ tabId: string }>;
export type SearchInput = { query?: unknown; limit?: unknown; newTab?: boolean; tabId?: string; runId?: string };

const QUERY_MAX = 300;
const LIMIT_DEFAULT = 8;
/** DuckDuckGo fills its list after the page loads: look again every 250 ms for up to 4 s before calling a page empty. */
const WAIT_MS = 4000;
const POLL_MS = 250;

const HINTS: Record<SearchFailure, string> = {
  blocked: "The search site asked to check that this is a person. The page is open in the agent's tab: tell the person, or try browser.read.v1.",
  no_results: "Mini found no results it could read. Try different words, or use browser.read.v1 on the open page.",
  unreadable: "Mini could not read the results. Use browser.read.v1 on the open page.",
};

/** The words to search: control and direction characters become one space, runs of space one, cut to 300; empty is refused. */
function cleanQuery(q: unknown): string {
  const text = typeof q === "string" ? spaceOutControls(q.replace(INVISIBLE, " ")) : "";
  const cut = text.slice(0, QUERY_MAX).trim();
  if (!cut) throw new MiniApiError("invalid_input", "Say what to search for.");
  return cut;
}

const cleanLimit = (l: unknown): number => (typeof l === "number" && Number.isFinite(l) ? Math.min(10, Math.max(1, Math.floor(l))) : LIMIT_DEFAULT);
/** An address read as words: escapes decoded (when they can be) and the usual separators turned into spaces, so the scan can see a phrase in a path. */
function wordsOfUrl(url: string): string {
  let text = url;
  try { text = decodeURIComponent(url); } catch { /* a stray % stays as it is */ }
  return text.replace(/[-_+/.?&=]+/g, " ");
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Read the page until it shows at least one candidate or the time is up. A page that cannot be read at all gives null. */
async function readResults(tabId: string, limit: number, input: SearchInput): Promise<RawSearchPage | null> {
  const script = searchScript(limit);
  const until = Date.now() + WAIT_MS;
  for (;;) {
    let page: RawSearchPage | null;
    try { page = await evalIn<RawSearchPage | null>(tabId, script); } catch { return null; }
    if (!page || !Array.isArray(page.candidates)) return null;
    if (page.candidates.length > 0 || Date.now() >= until) return page;
    await wait(POLL_MS);
    // The person may press Stop while the page fills: end at once instead of reading on for the rest of the wait.
    await assertNotStopped(input);
  }
}

export async function searchAction(input: SearchInput, navigate: Navigate) {
  await assertNotStopped(input);
  const query = cleanQuery(input?.query);
  const limit = cleanLimit(input?.limit);
  const choice = searchChoice.peek();
  const engine = searchName(choice);
  // The spread keeps the checked kin link navigate reads (a symbol key). Navigate's own errors (a refused address, a tab that is gone) pass through.
  const { query: _query, limit: _limit, ...rest } = input as Record<string, unknown>;
  const nav = await navigate({ ...rest, url: searchUrl(query, choice) } as NavigateInput);
  const tab = tabs.value.tabs.find((t) => t.id === nav.tabId);
  if (!tab) throw new MiniApiError("internal", "The tab closed while the page loaded.");
  const raw = await readResults(tab.id, limit, input);
  const results: SearchResult[] = parseResults(raw, limit);
  const now = tabs.value.tabs.find((t) => t.id === tab.id) ?? tab;
  const source = hostOf(now.url) || "the search page";
  const notes = takeNotes(tab.id);
  const tail = notes.length ? { notes } : {};
  if (results.length === 0) {
    const reason = classifyFailure(raw);
    // The page's words are still scanned for text aimed at an AI; the hint stays fixed Mini text.
    const injection = scanAll([typeof raw?.text === "string" ? raw.text : ""]);
    return { ok: false, reason, hint: HINTS[reason], query, engine, tabId: tab.id, url: now.url, injection, untrusted: untrustedEnvelope(source, ["results"], injection), ...tail };
  }
  // Addresses are a third party's text too (a path can carry words aimed at an AI), so they are scanned with the titles and snippets.
  const injection = scanAll(results.flatMap((r) => [r.title, r.snippet, wordsOfUrl(r.url)]));
  return { ok: true, query, engine, results, count: results.length, tabId: tab.id, url: now.url, title: now.title, injection, untrusted: untrustedEnvelope(source, ["results"], injection), ...tail };
}
