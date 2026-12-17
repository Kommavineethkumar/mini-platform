// A name for a tab group. A new group starts with the site of the tab that starts it, else "Group N" (`suggestGroupName`; the
// planner works it out and carries it in the action, so replaying the action on another base gives the same name). A group the
// Browser named itself then follows its tabs (`suggestGroupNameFor`): the site most of them share, else words their titles share,
// else "Group N". Pure: no clock, no storage, no network, no model.
import type { Tab } from "./types";
import { displayHost, isWebUrl } from "./url";

/** The longest a group name may be; the planner and the reducer both cut to it. */
export const MAX_GROUP_NAME = 40;
/** Second-level labels that sit before a two-letter country code (bbc.co.uk, foo.com.au). */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "or", "ne", "go"]);

/** "github" for docs.github.com; "" when the host is not a plain site name (address, localhost, odd characters). */
function siteLabel(url: string): string {
  if (!isWebUrl(url)) return "";
  const host = displayHost(url).toLowerCase();
  if (host.startsWith("[")) return "";
  const parts = host.replace(/:\d+$/, "").replace(/\.$/, "").split(".");
  if (parts.length < 2) return "";
  if (parts.some((p) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(p) || p.startsWith("xn--"))) return "";
  if (/^\d+$/.test(parts[parts.length - 1] ?? "")) return "";
  const last = parts[parts.length - 1] ?? "";
  const second = parts[parts.length - 2] ?? "";
  const label = parts.length >= 3 && /^[a-z]{2}$/.test(last) && SECOND_LEVEL.has(second) ? parts[parts.length - 3] ?? "" : second;
  return /^\d+$/.test(label) ? "" : label;
}

const norm = (name: string) => name.trim().toLowerCase();

export function suggestGroupName(tab: Pick<Tab, "url" | "private" | "agent">, existing: readonly string[]): string {
  const taken = new Set(existing.map(norm));
  const label = tab.private || tab.agent ? "" : siteLabel(tab.url);
  if (!label) {
    for (let n = existing.length + 1; n <= existing.length * 2 + 1; n++) if (!taken.has(norm(`Group ${n}`))) return `Group ${n}`;
    return `Group ${existing.length + 1}`;
  }
  const base = (label.charAt(0).toUpperCase() + label.slice(1)).slice(0, MAX_GROUP_NAME);
  if (!taken.has(norm(base))) return base;
  for (let n = 2; n <= existing.length + 2; n++) {
    const suffix = ` ${n}`;
    const name = base.slice(0, MAX_GROUP_NAME - suffix.length) + suffix;
    if (!taken.has(norm(name))) return name;
  }
  return base;
}

/** Words that say nothing about what a tab is for (a copy of the list Tidy uses: the Browser cannot import shell code). */
const FILLER = new Set([
  "the", "and", "for", "with", "from", "your", "you", "our", "are", "was", "how", "what", "why", "who", "when", "where",
  "this", "that", "these", "into", "about", "not", "new", "all", "any", "can", "get", "has", "have", "its", "out", "now",
  "page", "home", "tab", "untitled", "welcome", "sign", "login", "log", "inbox", "search", "results", "www", "com", "org",
  "http", "https", "html",
]);

/** The words of a title, in order, once each: lower case, three letters or more, not filler, not a number. */
function titleWords(title: string): string[] {
  const out: string[] = [];
  for (const w of title.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3 || FILLER.has(w) || /^\p{N}+$/u.test(w) || out.includes(w)) continue;
    out.push(w);
  }
  return out;
}

/** What the name of a group depends on. */
export type NameTab = Pick<Tab, "url" | "title" | "private" | "agent">;

/** A tab that counts towards its group's name: not private, not in the agent's hands. */
const counts = (t: NameTab) => !t.private && !t.agent;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The first `max` UTF-16 units of `s`, never leaving half of a letter outside the basic plane at the end. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const hi = s.charCodeAt(max - 1);
  return s.slice(0, hi >= 0xd800 && hi <= 0xdbff ? max - 1 : max);
}

/** `base`, or `base 2`, `base 3` … when another group already has that name; cut to `MAX_GROUP_NAME`. */
function unique(base: string, taken: ReadonlySet<string>): string {
  const first = clip(base, MAX_GROUP_NAME).trimEnd();
  if (!taken.has(norm(first))) return first;
  for (let n = 2; n <= taken.size + 2; n++) {
    const suffix = ` ${n}`;
    const name = clip(first, MAX_GROUP_NAME - suffix.length).trimEnd() + suffix;
    if (!taken.has(norm(name))) return name;
  }
  return first;
}

/** A name the person chose for a new group (a saved folder's name): `base` when free, else `base 2`, `base 3` …; a blank one is "Group". */
export function uniqueGroupName(base: string, existing: readonly string[]): string {
  return unique(base.trim() || "Group", new Set(existing.map(norm)));
}

/** The name `current` already is for `base` (the base itself or with a number after it), so a name that is still right is kept. */
const stillFits = (current: string, base: string) => {
  const c = norm(current), b = norm(clip(base, MAX_GROUP_NAME).trimEnd());
  return c === b || new RegExp(`^${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\d+$`).test(c);
};

/**
 * The name for a group from its tabs, in strip order. `existing` is every OTHER group's name; `current` is this group's name now
 * (kept while it is still right, so it does not flip between "Github 2" and "Github 3"). The rule:
 *  1. one site covers at least two thirds of the tabs: that site's name;
 *  2. else up to two title words that several tabs share;
 *  3. else "Group N".
 * Private tabs and the agent's tabs do not count; a group with none of the others keeps `current`.
 */
export function suggestGroupNameFor(tabs: readonly NameTab[], existing: readonly string[], current = ""): string {
  const taken = new Set(existing.map(norm));
  const eligible = tabs.filter(counts);
  if (eligible.length === 0) return current.trim() ? current : suggestGroupName({ url: "", private: false, agent: false }, existing);
  const sites = new Map<string, number>();
  for (const t of eligible) {
    const label = siteLabel(t.url);
    if (label) sites.set(label, (sites.get(label) ?? 0) + 1);
  }
  let site = "";
  let siteCount = 0;
  for (const [label, n] of sites) if (n > siteCount) { site = label; siteCount = n; }
  let base = "";
  if (site && siteCount * 3 >= eligible.length * 2) base = cap(site);
  if (!base) {
    const tally = new Map<string, { n: number; first: number }>();
    for (const t of eligible) {
      for (const w of titleWords(t.title)) {
        const have = tally.get(w);
        if (have) have.n++;
        else tally.set(w, { n: 1, first: tally.size });
      }
    }
    const need = Math.max(2, Math.ceil(eligible.length / 3));
    const shared = [...tally].filter(([, v]) => v.n >= need).sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first).slice(0, 2).map(([w]) => w);
    // Words are listed in the order they come first in the strip, so "Rust async" does not become "Async rust" by count.
    shared.sort((a, b) => (tally.get(a)?.first ?? 0) - (tally.get(b)?.first ?? 0));
    if (shared.length) base = cap(shared.join(" "));
  }
  if (base) return stillFits(current, base) && !taken.has(norm(current)) ? current : unique(base, taken);
  if (/^Group \d+$/.test(current) && !taken.has(norm(current))) return current;
  return suggestGroupName({ url: "", private: false, agent: false }, existing);
}
