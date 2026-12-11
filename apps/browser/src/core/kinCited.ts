// Kin (ROOMS-SPEC 3.8, `cites`): a page or a selection the person saves to Notes ("Save page to Notes", "Save selection to
// Notes", integrations.ts) names the tab it came from, so the note cites that tab: the tab's mark reads "Cited in" the note and
// pulling either one's thread lights the other.
//
// The Browser names only its own tab's sidebar id in `create.note`'s `kinFrom`, never its address in place of an id. Who sent
// it comes from Mini, never from the data: the host runs Notes' `notes.create.v1` as the Browser, and Notes keeps the id only
// from that stamped sender (apps/notes/src/worker.ts `captureSource`). Never for a private tab (one is never shared at all) or a
// tab an agent drives (what is on it is the agent's, not a page the person kept), so such a capture is saved with no link.
import type { Tab } from "./types";

/** The tab id a capture to Notes may name, or undefined for a private or agent-driven tab. Pure. */
export function citedTabOf(t: Pick<Tab, "id" | "private" | "agent">): string | undefined {
  return !t.private && !t.agent && typeof t.id === "string" && t.id.trim() ? t.id : undefined;
}
