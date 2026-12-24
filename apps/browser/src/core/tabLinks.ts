// "Copy links for this group" and "Copy all tab links" (tab menu): the web addresses of the tabs this Browser holds, one per line.
// Pure: no DOM, no host calls. Built only from the tab list the Browser already has; nothing is sent anywhere.
import { EXPORT_CHARS_PERSON } from "./tabsMarkdown";
import type { Tab, TabsState } from "./types";
import { isWebUrl } from "./url";

export const COPY_LINKS_GROUP = "copyLinks:group";
export const COPY_LINKS_WINDOW = "copyLinks:window";

/** The longest address that is listed (the same limit as one Markdown link, core/tabsMarkdown.ts). */
const ADDRESS_MAX = 2_000;
/** Whitespace, control and invisible characters (line breaks, zero-width, direction marks, tag characters): an address with one could forge another line or hide text. Same set as core/tabsMarkdown.ts. */
const UNSAFE_RANGES = [[0, 0x1f], [0x7f, 0x9f], [0xad], [0x61c], [0x180e], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff], [0xfff9, 0xfffb], [0xe0000, 0xe007f]];
const hex = (n: number) => `\\u{${n.toString(16)}}`;
// Built from code points (as core/tabsMarkdown.ts does) so no control character is written into a pattern.
const UNSAFE = new RegExp(`[\\s${UNSAFE_RANGES.map(([a, b]) => hex(a) + (b === undefined ? "" : `-${hex(b)}`)).join("")}]`, "u");

/** Fast zero-regex check for clean printable ASCII http(s) URLs (0x21..0x7e contains no whitespace or UNSAFE code points). */
function isSafeAsciiWebUrl(s: string): boolean {
  const len = s.length;
  if (len < 8) return false;
  if (s.charCodeAt(0) === 104 && s.charCodeAt(1) === 116 && s.charCodeAt(2) === 116 && s.charCodeAt(3) === 112) {
    let i: number;
    if (s.charCodeAt(4) === 115 && s.charCodeAt(5) === 58 && s.charCodeAt(6) === 47 && s.charCodeAt(7) === 47) i = 8;
    else if (s.charCodeAt(4) === 58 && s.charCodeAt(5) === 47 && s.charCodeAt(6) === 47) i = 7;
    else return false;
    for (; i < len; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x21 || c > 0x7e) return false;
    }
    return true;
  }
  return false;
}

/** The clean web address of a tab that may be listed, or "" for any other. Private, agent, peek and snoozed tabs are never listed; a sleeping tab is. */
export function shareable(t: Tab): string {
  if (t.private || t.agent || t.peek || t.snoozedUntil) return "";
  const raw: unknown = t.url;
  if (typeof raw !== "string" || raw.length > ADDRESS_MAX) return "";
  if (isSafeAsciiWebUrl(raw)) return raw;
  const url = raw.trim();
  return isWebUrl(url) && !UNSAFE.test(url) ? url : "";
}

/** Which tabs to list: a group's, or every tab in this Browser's list. */
export type LinkScope = { group: string } | "window";

/** The addresses to copy, in strip order, each once (its first place wins). Stops before the character cap, never in the middle of a link. */
export function linksOf(s: Pick<TabsState, "tabs">, scope: LinkScope): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let chars = 0;
  for (const t of s.tabs) {
    if (scope !== "window" && t.group !== scope.group) continue;
    const url = shareable(t);
    if (!url || seen.has(url)) continue;
    const next = chars + url.length + (out.length ? 1 : 0);
    if (next > EXPORT_CHARS_PERSON) break;
    seen.add(url);
    out.push(url);
    chars = next;
  }
  return out;
}

/** The tabs whose pages may be saved or listed, in strip order, each address once (its first place wins). No character cap: that is the copy's own limit. */
export function shareableTabs(s: Pick<TabsState, "tabs">, scope: LinkScope): Array<{ tab: Tab; url: string }> {
  const out: Array<{ tab: Tab; url: string }> = [];
  const seen = new Set<string>();
  for (const tab of s.tabs) {
    if (scope !== "window" && tab.group !== scope.group) continue;
    const url = shareable(tab);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({ tab, url });
  }
  return out;
}

/** The text that goes on the clipboard. */
export const linksText = (links: readonly string[]): string => links.join("\n");

/** Whether the tab list has at least 2 different links, and which groups do. Builds no text. */
export interface CopyLinkFlags { all: boolean; groups: ReadonlySet<string> }

const flagsCache = new WeakMap<readonly Tab[], CopyLinkFlags>();

/** One pass over the tabs (kept for the same list, so a menu built for every tab scans once). */
export function copyLinkFlags(s: Pick<TabsState, "tabs">): CopyLinkFlags {
  const cached = flagsCache.get(s.tabs);
  if (cached) return cached;
  let first: string | undefined;
  let all = false;
  const groupFirst = new Map<string, string>();
  const groups = new Set<string>();
  for (let i = 0; i < s.tabs.length; i++) {
    const t = s.tabs[i]!;
    if (all && (!t.group || groups.has(t.group))) continue;
    const url = shareable(t);
    if (!url) continue;
    if (first === undefined) first = url;
    else if (first !== url) all = true;
    if (!t.group || groups.has(t.group)) continue;
    const at = groupFirst.get(t.group);
    if (at === undefined) groupFirst.set(t.group, url);
    else if (at !== url) groups.add(t.group);
  }
  const flags: CopyLinkFlags = { all, groups };
  flagsCache.set(s.tabs, flags);
  return flags;
}

/** The two rows one tab's menu offers; a private or agent tab gets neither. */
export interface CopyLinkRows { all: boolean; group: boolean }

export function copyRowsOf(t: Tab, f: CopyLinkFlags): CopyLinkRows {
  if (t.private || t.agent) return { all: false, group: false };
  return { all: f.all, group: !!t.group && f.groups.has(t.group) };
}
