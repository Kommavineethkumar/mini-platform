// Kin (ROOMS-SPEC 3.8, `cites`): a page or a selection the person saves to Notes ("Save page to Notes", "Save selection to
// Notes", integrations.ts) names the tab it came from, so the note cites that tab: the tab's mark reads "Cited in" the note and
// pulling either one's thread lights the other.
//
// The Browser names only its own tab's sidebar id in `kinFrom`, never its address in place of an id: in the params that open
// Notes' capture sheet ("Save page to Notes", "Save selection to Notes"), and in `create.note`'s data ("Send all highlights to
// Notes"). Who sent it comes from Mini, never from the data: the shell stamps the sheet's params with the Browser's id and
// Notes' own view passes that on when the person saves (apps/notes/src/capture), and the host runs `create.note`'s
// `notes.create.v1` as the Browser, where Notes keeps the id only from that stamped sender (worker.ts `captureSource`). Never for a private tab (one is never shared at all) or a
// tab an agent drives (what is on it is the agent's, not a page the person kept), so such a capture is saved with no link.
//
// Beside the id it names the page the tab showed when the person saved it, in `kinPage` beside it: origin and path only
// (no query, fragment or user info, an http(s) page only; `kinCitedPage` in @mini/types), so the note's `cites` link can say
// which page it cited and the Highlights rail says "Cited in" the note only while the tab still shows that page (the tab may
// move on). The same rule as the id: never for a private tab or one an agent drives.
import { kinCitedPage } from "@mini/types";
import { pageKey } from "./highlights";
import type { Tab } from "./types";

/** The tab id a capture to Notes may name, or undefined for a private or agent-driven tab. Pure. */
export function citedTabOf(t: Pick<Tab, "id" | "private" | "agent">): string | undefined {
  return !t.private && !t.agent && typeof t.id === "string" && t.id.trim() ? t.id : undefined;
}

/**
 * The page a capture to Notes may name beside the tab's id: the tab's address as origin and path, or undefined for a private
 * or agent-driven tab, a page that is not on the web, or an address over the host's cap. Pure.
 */
export function citedPageOf(t: Pick<Tab, "id" | "private" | "agent" | "url">): string | undefined {
  if (!citedTabOf(t) || typeof t.url !== "string") return undefined;
  try {
    const u = new URL(t.url);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return undefined;
    return kinCitedPage(`${u.protocol}//${u.host}${u.pathname}`) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a note of highlights ("Send all highlights to Notes" on the Highlights rail) may name: the tab in front and its page,
 * the same `kinFrom` and `kinPage` "Save page to Notes" sends, both or neither. Only while that tab still shows the page the
 * highlights were kept on (the same `pageKey`), and never for a private page, a private or agent-driven tab, a page that is
 * not on the web or an address over the host's cap. Pure.
 */
export function citedHighlightsOf(
  tab: { id: string; private?: boolean | undefined; agent?: boolean | undefined; url: string } | undefined,
  pageUrl: string,
  pagePrivate?: boolean,
): { kinFrom?: string; kinPage?: string } {
  if (!tab || pagePrivate) return {};
  const t = { id: tab.id, private: !!tab.private, agent: !!tab.agent, url: tab.url };
  const kinFrom = citedTabOf(t);
  if (!kinFrom || typeof t.url !== "string" || typeof pageUrl !== "string") return {};
  const here = pageKey(pageUrl);
  if (!here || pageKey(t.url) !== here) return {};
  const kinPage = citedPageOf(t);
  return kinPage ? { kinFrom, kinPage } : {};
}
