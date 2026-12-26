// A live card asked for in another app of Mini's (Labs, `labs.sitecards`): Builder's "Live card" opens the website here with the words the
// person typed there (`{ url, liveCard }`), and the card's dialog opens on it with those words in its box. Nothing is asked, made or
// saved by that: the person still presses Ask the agent, or picks the parts, and Save. Pure.
import type { Tab } from "./types";

export const MAX_WISH = 300;
/** The words a card was asked for with, or null when the params ask for none. */
export function cardWish(params: Readonly<Record<string, unknown>>): string | null {
  const w = params.liveCard;
  if (typeof w !== "string" || typeof params.url !== "string" || params.tabId !== undefined) return null;
  return [...w.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim()].slice(0, MAX_WISH).join("");
}

const site = (u: string): string => { try { const { protocol, host } = new URL(u); return /^https?:$/.test(protocol) ? host.replace(/^www\./, "") : ""; } catch { return ""; } };
/**
 * Only a site was named, not a page of it: the tab the person used last there, where they are signed in and where they left it, so no
 * second one opens. Null when a page was named or none is open.
 */
export function openTabOfSite(url: string, tabs: readonly Pick<Tab, "id" | "url" | "private" | "agent" | "snoozedUntil" | "lastActive">[]): string | null {
  const host = site(url);
  try { const u = new URL(url); if (!host || u.pathname.length > 1 || u.search || u.hash) return null; } catch { return null; }
  const there = tabs.filter((t) => !t.private && !t.agent && !t.snoozedUntil && site(t.url) === host);
  return there.sort((a, b) => b.lastActive - a.lastActive)[0]?.id ?? null;
}
