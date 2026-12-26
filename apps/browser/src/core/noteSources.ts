// "Open them all" in a note's sources (Notes): its web pages as tabs in one group named after the note, in the background. Pure; the
// worker's `browser.tabs.sources.v1` does the reading and writing. The tabs are asleep, so nothing is loaded until the person goes
// to one. A page some ordinary tab already shows stays where it is and gets no second tab: a private or agent tab does not count, and
// the answer never says that there is one.
import { parseSource } from "@mini/sdk/source";
import { isNotesActor } from "@mini/sdk/kept";
import { receiveTabs, type AcrossTab } from "./across";
import { OPEN_ALL_CAP } from "./bookmarks";
import { uniqueGroupName } from "./groupName";
import { tabShowing } from "./openQuote";
import { tabName } from "./tabs";
import { GROUP_COLORS, type TabsState } from "./types";
import { isWebUrl } from "./url";

/** The most pages one press opens. */
export const SOURCES_MAX = OPEN_ALL_CAP;
export interface SourcePages { name: string; pages: { url: string; title: string }[] }
export interface OpenedSources { /** Tabs that were added. */ opened: number; /** Pages that were open already. */ already: number; /** The group they are in; null when one page alone was added. */ group: string | null; ids: string[] }

/** What was asked, checked: each page once, its address as a source has it. A string says what is wrong. */
export function readSourcePages(v: unknown): SourcePages | string {
  const o = (v && typeof v === "object" ? v : {}) as { name?: unknown; pages?: unknown };
  if (!Array.isArray(o.pages) || !o.pages.length || o.pages.length > SOURCES_MAX) return `Open between 1 and ${SOURCES_MAX} pages at a time.`;
  const pages = new Map<string, { url: string; title: string }>();
  for (const p of o.pages as ({ url?: unknown; title?: unknown } | null)[]) {
    const s = parseSource({ kind: "page", url: p?.url, title: p?.title });
    if (s?.kind !== "page" || !isWebUrl(s.url)) return "Only pages on the web can be opened.";
    if (!pages.has(s.url)) pages.set(s.url, { url: s.url, title: s.title ?? "" });
  }
  return { name: tabName(typeof o.name === "string" ? o.name : "") || "Sources", pages: [...pages.values()] };
}

/** Only the person's own press: in Mini itself, or in Notes with no agent run behind it. */
export const mayOpenSources = (actor: { kind?: string; appId?: string } | undefined, task: unknown): boolean =>
  (actor?.kind === "user" && !task) || isNotesActor(actor, task);

export function openSources(s: TabsState, ask: SourcePages, env: { now: number; id: (p: string) => string }): { state: TabsState; result: OpenedSources } {
  const fresh = ask.pages.filter((p) => !tabShowing(p.url, s.tabs)), already = ask.pages.length - fresh.length;
  if (!fresh.length) return { state: s, result: { opened: 0, already, group: null, ids: [] } };
  const same = s.groups.find((g) => g.name.trim().toLowerCase() === ask.name.toLowerCase());
  // A group of that name takes them, so the same press later goes on in it. Not one that follows a team's, or has a private tab.
  const taken = !!same && (!!same.team || s.tabs.some((t) => t.group === same.id && (t.private || t.agent)));
  const name = taken ? uniqueGroupName(ask.name, s.groups.map((g) => g.name)) : same?.name ?? ask.name;
  const group = fresh.length > 1 || (same && !taken) ? { name, color: GROUP_COLORS[s.groups.length % GROUP_COLORS.length] ?? "" } : undefined;
  const { state, receipt } = receiveTabs(s, fresh.map((p): AcrossTab => ({ ...p, ...(group ? { group } : {}) })), [], env);
  return { state, result: { opened: receipt.added.length, already, group: group?.name ?? null, ids: receipt.added.map((t) => t.id) } };
}
