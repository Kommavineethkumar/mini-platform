// The pages a team collected, as the address bar looks through them: the reading list and the tab groups the team shares, by title,
// address, who added each and what they said about it. Pure; the lists are in teamPages.ts and teamGroups.ts beside this.
//
// Such a row is somebody else's words over an address they chose, so it is only ever an offer: it stands under everything
// else, is never the top hit, never completes what is typed, and opens only when it is picked. What is typed is not told to anybody.
import { addrOf, type Addr } from "./suggest";
import type { TeamGroupRow } from "./teamGroups";
import { teamPageName, type TeamRow } from "./teamPages";
import { hostOf, unicodeHost } from "./url";

export interface TeamFind {
  url: string; title: string;
  /** Said after the title: the site, who added it and why, or the shared group it is in. */
  sub: string;
  /** What the words typed are looked for in besides the address, in lower case, title first. */
  text: string; hay: string; addr: Addr;
}

function find(url: string, title: string, who: string, about: string): TeamFind {
  const addr = addrOf(url), text = [title, who, about].filter(Boolean).join(" ").toLowerCase();
  return { url, title, sub: `${unicodeHost(addr.host || hostOf(url))} · ${who}${about ? `: ${about}` : ""}`, text, hay: `${text}\0${addr.matchKey}`, addr };
}

/** Every page once, the reading list first: there somebody said why. */
export function teamFinds(pages: readonly TeamRow[], groups: readonly TeamGroupRow[]): TeamFind[] {
  const all = [
    ...pages.map((p) => find(p.url, teamPageName(p), p.mine ? "You" : p.by.name || "A teammate", p.why ?? "")),
    ...groups.flatMap((g) => g.pages.map((p) => find(p.url, teamPageName(p), g.name, ""))),
  ];
  const seen = new Set<string>();
  return all.filter((f) => !seen.has(f.addr.key) && !!seen.add(f.addr.key));
}
