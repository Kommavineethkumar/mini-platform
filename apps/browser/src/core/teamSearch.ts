// One search over everything on the Team side of Read later: the pages, the tab groups, the short links, the notes on sites, the watched pages and what is out of date. Pure.
import { teamPageName, type TeamRow } from "./teamPages";
import type { TeamGroupRow } from "./teamGroups";
import { linkWords, type TeamLinkRow } from "./teamLinks";
import type { TeamOldRow } from "./teamOld";
import type { TeamPassages } from "./teamPassages";
import type { TeamReplies } from "./teamReplies";
import { siteName, type TeamSiteRow } from "./teamSites";
import type { TeamTakes } from "./teamTakes";
import type { TeamWantRow } from "./teamWants";
import type { TeamWatchRow } from "./teamWatches";

export interface TeamLists { pages: readonly TeamRow[]; passages: TeamPassages; replies?: TeamReplies; takes?: TeamTakes; groups: readonly TeamGroupRow[]; links: readonly TeamLinkRow[]; sites: readonly TeamSiteRow[]; watches: readonly TeamWatchRow[]; wants?: readonly TeamWantRow[]; old?: readonly TeamOldRow[] }
export interface TeamHits { pages: readonly TeamRow[]; groups: readonly TeamGroupRow[]; links: readonly TeamLinkRow[]; sites: readonly TeamSiteRow[]; watches: readonly TeamWatchRow[]; wants: readonly TeamWantRow[]; old: readonly TeamOldRow[]; count: number;
  /** The pages that were found in a group whose own name was not, by group. */
  only: ReadonlyMap<string, ReadonlySet<string>> }

export const searchText = (value: string): string => value.toLowerCase().replaceAll("ς", "σ").normalize("NFC");
export const searchWords = (typed: string): string[] => searchText(typed).split(/\s+/).filter(Boolean);

/** What has every word. A group counts once, whether its own name was found or pages in it. */
export function searchTeam(l: TeamLists, words: readonly string[]): TeamHits {
  const has = (...parts: (string | undefined)[]) => { const text = searchText(parts.filter(Boolean).join(" ")); return words.every((w) => text.includes(w)); };
  const pages = l.pages.filter((p) => has(teamPageName(p), p.url, p.why, p.by.name, ...(l.passages[p.id] ?? []).flatMap((q) => [q.quote, q.say, q.by.name, ...(l.replies?.[q.id] ?? []).flatMap((r) => [r.reply, r.by.name])]), ...(l.takes?.[p.id] ?? []).flatMap((t) => [t.take, t.by.name])));
  const only = new Map<string, ReadonlySet<string>>();
  const groups = l.groups.filter((g) => {
    if (has(g.name, g.by.name)) return true;
    const own = g.pages.filter((p) => has(g.name, g.by.name, teamPageName(p), p.url, p.quote, p.by.name));
    if (own.length) only.set(g.id, new Set(own.map((p) => p.id)));
    return own.length > 0;
  });
  const links = l.links.filter((x) => has(linkWords(x.name), teamPageName(x), x.url, x.by.name));
  const sites = l.sites.filter((s) => has(siteName(s.site), s.site, s.text, s.by.name));
  const watches = l.watches.filter((w) => has(teamPageName(w), w.url, w.ask, w.state?.changes?.[0]?.now, w.by.name, ...w.others.map((p) => p.name)));
  const wants = (l.wants ?? []).filter((w) => has(w.want, w.by.name, ...w.finds.flatMap((f) => [teamPageName(f), f.url, f.by.name])));
  const old = (l.old ?? []).filter((o) => has(teamPageName(o), o.url, o.why, o.to && teamPageName(o.to), o.to?.url, o.by.name));
  return { pages, groups, links, sites, watches, wants, old, only, count: pages.length + groups.length + links.length + sites.length + watches.length + wants.length + old.length };
}
