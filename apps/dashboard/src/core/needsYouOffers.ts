// What a request on "Needs you" may offer (TRUST-SPEC.md 5.11, safety rule 7). Pure.
//
// The Dashboard shows a request's title and risk only, never the four cells, so it never says yes at medium or high risk:
// there it offers Don't allow and Open. At low risk it may also offer Allow once. Every button opens Requests, where the
// person sees the whole request and confirms; nothing on the Dashboard makes a lasting yes.

export type NeedsYouOffer = "deny" | "once" | "open" | "review";

/** The buttons for one request, the safest first. `inline` is the person's or org's inline approvals choice. */
export function needsYouOffers(risk: "low" | "medium" | "high", inline: boolean): NeedsYouOffer[] {
  if (!inline) return ["review"];
  return risk === "low" ? ["deny", "once"] : ["deny", "open"];
}

/** May the Dashboard offer a yes for a request at this risk? */
export const dashboardMayAllow = (risk: "low" | "medium" | "high"): boolean => risk === "low";

export const NEEDS_YOU_LABEL: Record<NeedsYouOffer, string> = { deny: "Don't allow", once: "Allow once", open: "Open", review: "Review" };
