// Labs: X-ray (browse.html#xray, BRW-20 content blocking), every cut in one place. Cuts are kept per page site on this
// device, so until now the only way to see or lift the cuts made for a site was to visit it. Site information's X-ray
// part now gathers, from any page, what holds on every other site: the sites cut for each page site, the every-site
// cuts let through there, whether its cuts are paused, and the every-site cuts this page doesn't show. Each can be
// lifted (or a let-through cut again) on the person's own press, with Undo for that press. Pure: what to list and what
// the words say. Nothing is cut or lifted until the press, nothing is fetched, and nothing reaches the Agent.
import type { Cuts } from "./cuts";

/** One other page site and what holds on its pages. `cut` and `letThrough` can be changed from this tab; the
 *  `...Outside` lists were saved from a regular tab while this is a private one, so they are changed from there. */
export interface OtherSite {
  page: string;
  cut: string[];
  cutOutside: string[];
  letThrough: string[];
  letThroughOutside: string[];
  paused: boolean;
}

/** An every-site cut this page doesn't list: the page's own site, or one its own company runs. `outside` as above. */
export interface OtherEverywhere {
  site: string;
  outside: boolean;
}

export interface AllCuts {
  sites: OtherSite[];
  everywhere: OtherEverywhere[];
}

export interface AllCutsInput {
  /** This page's site, which the cut part above already shows. */
  here: string;
  isPrivate: boolean;
  cuts: Cuts;
  privateCuts: Cuts;
  letThrough: Cuts;
  privateLetThrough: Cuts;
  paused: readonly string[];
  privatePaused: readonly string[];
  everywhere: readonly string[];
  privateEverywhere: readonly string[];
  /** Every-site cuts the cut part above already lists on this page (cut here, or let through here). */
  shownAbove: readonly string[];
}

const list = (map: Cuts, page: string) => map[page] ?? [];

/** What holds on every other page site, sorted by name, and the every-site cuts this page doesn't list. In a regular tab
 *  only what is saved; in a private tab also what private tabs hold until the Browser closes. */
export function allCutsOf(i: AllCutsInput): AllCuts {
  const every = new Set([...i.everywhere, ...(i.isPrivate ? i.privateEverywhere : [])]);
  const pages = new Set([...Object.keys(i.cuts), ...Object.keys(i.letThrough), ...(i.isPrivate ? [...Object.keys(i.privateCuts), ...Object.keys(i.privateLetThrough)] : [])]);
  const sites: OtherSite[] = [];
  for (const page of [...pages].sort()) {
    if (!page || page === i.here) continue;
    const saved = list(i.cuts, page);
    const savedLet = list(i.letThrough, page).filter((s) => every.has(s));
    const mine = i.isPrivate ? list(i.privateCuts, page).filter((s) => !saved.includes(s)) : saved;
    const mineLet = i.isPrivate ? list(i.privateLetThrough, page).filter((s) => every.has(s) && !savedLet.includes(s)) : savedLet;
    const row: OtherSite = {
      page,
      cut: mine,
      cutOutside: i.isPrivate ? saved : [],
      letThrough: mineLet,
      letThroughOutside: i.isPrivate ? savedLet : [],
      paused: i.paused.includes(page) || (i.isPrivate && i.privatePaused.includes(page)),
    };
    if (row.cut.length + row.cutOutside.length + row.letThrough.length + row.letThroughOutside.length) sites.push(row);
  }
  const everywhere = [...every]
    .filter((s) => !i.shownAbove.includes(s))
    .sort()
    .map((site) => ({ site, outside: i.isPrivate && i.everywhere.includes(site) }));
  return { sites, everywhere };
}

/** How many entries the list holds, for its button. */
export const allCutsCount = (a: AllCuts): number => a.sites.length + a.everywhere.length;

const join = (s: readonly string[]) => (s.length <= 1 ? s.join("") : `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}`);
const sitesWord = (n: number) => `${n} ${n === 1 ? "site" : "sites"}`;

/** Rows shown before "Show all". */
export const ALL_CUTS_FIRST = 6;

/** The button that opens the list: "Cuts on other sites, 3". */
export const allCutsButton = (a: AllCuts): string => `Cuts on other sites, ${allCutsCount(a)}`;
export const ALL_CUTS_TITLE = "See the cuts you made for other sites, and lift any of them, without visiting those sites";

/** The words at the top of the open list. */
export function allCutsLead(a: AllCuts, isPrivate: boolean): string {
  const n = a.sites.length;
  const parts: string[] = [];
  if (n) parts.push(`${n === 1 ? "1 other site has" : `${n} other sites have`} cuts of ${n === 1 ? "its" : "their"} own`);
  if (a.everywhere.length) parts.push(`${sitesWord(a.everywhere.length)} cut on every site ${a.everywhere.length === 1 ? "isn't" : "aren't"} listed above`);
  const lead = parts.length ? `${parts.join(", and ")}.` : "No cuts on other sites.";
  return isPrivate ? `${lead} Cuts made in private tabs last until the Browser closes.` : lead;
}

/** A page site's detail: "3 sites cut: a.test, b.test and c.test" with what is let through and whether it's paused. */
export function otherSiteDetail(r: OtherSite): string {
  const cut = [...r.cut, ...r.cutOutside];
  const lets = [...r.letThrough, ...r.letThroughOutside];
  const parts: string[] = [];
  if (cut.length) parts.push(`${sitesWord(cut.length)} cut: ${join(cut)}`);
  if (lets.length) parts.push(`let through: ${join(lets)}`);
  const line = parts.join("; ");
  return r.paused ? `${line}, paused` : line;
}

export const UNCUT_ALL = "Uncut all";
export const CUT_AGAIN = "Cut again";

/** What Uncut all will do. */
export const uncutAllTitle = (page: string, sites: readonly string[]): string => `Let pages of ${page} load from ${join(sites)} again`;
/** What Cut again will do. */
export const cutAgainTitle = (page: string, sites: readonly string[]): string => `Pages of ${page} load nothing more from ${join(sites)}, as on every other site`;
/** What Uncut will do for an every-site cut. */
export const uncutEverywhereTitle = (site: string): string => `Let every site load from ${site} again`;

/** Saved from a regular tab while this is a private one. */
export const FROM_REGULAR = "Change from a regular tab";

/** The line after a press, before Undo. */
export function allCutsDone(kind: "uncut" | "cutAgain" | "everywhere", page: string, n: number): string {
  if (kind === "everywhere") return `Every site can load from ${page} again.`;
  const what = kind === "uncut" ? `Uncut ${sitesWord(n)} on ${page}.` : `Cut ${sitesWord(n)} on ${page} again.`;
  return `${what} Open pages of ${page} show it when they reload.`;
}

/** The words under the list. */
export const ALL_CUTS_NOTE = "Only what you cut is listed. Nothing changes until you press, and pages already open change when they reload.";
