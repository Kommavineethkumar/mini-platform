// Kin (ROOMS-SPEC 3.8, `cites`): a page or a selection the person saves to Notes ("Save page to Notes", "Save selection to
// Notes", integrations.ts) names the tab it came from, so the note cites that tab: the tab's mark reads "Cited in" the note and
// pulling either one's thread lights the other.
//
// The Browser names only its own tab's sidebar id in `create.note`'s `kinFrom`, never its address in place of an id. Who sent
// it comes from Mini, never from the data: the host runs Notes' `notes.create.v1` as the Browser, and Notes keeps the id only
// from that stamped sender (apps/notes/src/worker.ts `captureSource`). Never for a private tab (one is never shared at all) or a
// tab an agent drives (what is on it is the agent's, not a page the person kept), so such a capture is saved with no link.
//
// Beside the id it names the page the tab showed when the person saved it, in `create.note`'s `kinPage`: origin and path only
// (no query, fragment or user info, an http(s) page only; `kinCitedPage` in @mini/types), so the note's `cites` link can say
// which page it cited and the Highlights rail says "Cited in" the note only while the tab still shows that page (the tab may
// move on). The same rule as the id: never for a private tab or one an agent drives.
import { kinCitedPage } from "@mini/types";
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
