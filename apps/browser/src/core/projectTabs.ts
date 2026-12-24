// A project's closed pages, as they were (Labs: Projects; docs/design/projects.md). Recently closed tabs (closed.ts) hold only the last
// few, so a project left on Monday had lost its groups, places and profiles by Friday. This list keeps the same record for longer, and
// only for tabs the shell says are in one of the person's projects. Pure: projectTabs.ts stores it, projectReopen.ts opens from it.
//
// Never a private, an Agent's or a Peek tab: a record starts as a `closedEntry`, which has none of them. The address is kept as a
// project keeps it (`pageUrl`), with no sign-in in it.
import { isCleanPageUrl, pageUrl } from "@mini/types/pageAddress";
import { pageItemId } from "@mini/types/projectPick";
import { CLOSED_CAP, isTabId, readClosed, type ClosedTab } from "./closed";
import type { Tab, TabsState } from "./types";

/** Pages kept, over all projects of a workspace; the ones closed longest ago fall off. */
export const PROJECT_TABS_CAP = 300;
/** Pages one press opens at most. They cost a row each, not a page: only the one in front loads. */
export const PAGES_AT_ONCE = 60;
const VERSION = 1;

export interface ProjectTab extends ClosedTab {
  tabId: string;
  /** When it was last in front, so the page the person was on last is the one that comes back in front. */
  lastActive?: number;
}

// ---------------------------------------------------------------- the list

/** The id a project has for a page that was put in without a tab of its own (`pageItemId`): a link, a bookmark, a visit. */
const isPageItemId = (v: unknown): v is string => typeof v === "string" && v.startsWith("page:") && isCleanPageUrl(v.slice(5));
/** The record of such a page, so it opens in the project profile it is from. */
export function linkTabOf(url: string, title: string, profile: string, now: number): ProjectTab | null {
  const clean = pageUrl(url);
  return clean ? { url: clean, title, profile, closedAt: now, tabId: pageItemId(clean) } : null;
}

/** The record a project keeps of a tab that closes. `scroll` and `before` are given where the closed ring's own are not enough. */
export function projectTabOf(e: ClosedTab, o: { lastActive?: number; scroll?: { x: number; y: number }; before?: string[] } = {}): ProjectTab | null {
  const url = pageUrl(e.url);
  if (!url || !(isTabId(e.tabId) || isPageItemId(e.tabId))) return null;
  const { home, ...rest } = e;
  const homeUrl = home && pageUrl(home.url);
  const scroll = e.scroll ?? o.scroll;
  return {
    ...rest, url, tabId: e.tabId,
    ...(home && homeUrl ? { home: { ...home, url: homeUrl } } : {}),
    ...(scroll ? { scroll } : {}), ...(o.before ? { before: o.before } : {}),
    ...(typeof o.lastActive === "number" && o.lastActive > 0 ? { lastActive: o.lastActive } : {}),
  };
}

/** Put records in, newest first, one for each tab. */
export function keepProjectTabs(list: readonly ProjectTab[], add: readonly ProjectTab[]): ProjectTab[] {
  if (!add.length) return list as ProjectTab[];
  const ids = new Set(add.map((r) => r.tabId));
  return [...add, ...list.filter((r) => !ids.has(r.tabId))].sort((a, b) => b.closedAt - a.closedAt).slice(0, PROJECT_TABS_CAP);
}

/** The list without what `gone` picks; the same list when it picks nothing. */
export function dropProjectTabs(list: readonly ProjectTab[], gone: (r: ProjectTab) => boolean): ProjectTab[] {
  return list.some(gone) ? list.filter((r) => !gone(r)) : list as ProjectTab[];
}

export const savedProjectTabs = (list: readonly ProjectTab[]) => ({ v: VERSION, tabs: list });

/** What storage holds, as a safe list. `keep`: a newer Mini wrote it, or it does not read, so it is never written over. */
export function readProjectTabs(raw: unknown): { list: ProjectTab[]; keep: boolean } {
  if (raw === undefined || raw === null) return { list: [], keep: false };
  const o = raw as { v?: unknown; tabs?: unknown };
  if (typeof raw !== "object" || o.v !== VERSION || !Array.isArray(o.tabs)) return { list: [], keep: true };
  const seen = new Set<string>();
  const list = o.tabs.slice(0, PROJECT_TABS_CAP).flatMap((r: unknown) => {
    const e = readClosed([r])[0]; // the ring's own checks, a record at a time
    const tabId = (r as { tabId?: unknown } | null)?.tabId; // the ring knows only tabs
    const rec = e && projectTabOf(isPageItemId(tabId) ? { ...e, tabId } : e, { lastActive: Number((r as { lastActive?: unknown }).lastActive) });
    if (!rec || seen.has(rec.tabId)) return [];
    seen.add(rec.tabId);
    return [rec];
  });
  return { list, keep: false };
}

/**
 * A closing tab's place when more tabs close than a place can name: with every tab it names closed too, the last one gives way to
 * the nearest that stays open, so a page brought back alone still finds where it was.
 */
export function withOpenNeighbour(before: string[] | undefined, stays: readonly string[]): string[] | undefined {
  const near = stays[0];
  if (!before || !near || before.length < CLOSED_CAP || before.some((id) => stays.includes(id))) return before;
  return [...before.slice(0, CLOSED_CAP - 1), near];
}

// ---------------------------------------------------------------- opening them again

/** One page of a project, as the shell names it: the tab id it had, its address and its name. */
export interface AskedPage { id: string; url: string; title: string }
/** "Open these as they were." `front` is the one to show; without it, the one that was in front last. */
export interface PagesAsk { workspace: string; pages: AskedPage[]; front?: string }

/** What the shell asked, or null when it does not read. */
export function parsePagesAsk(v: unknown): PagesAsk | null {
  const a = v as { workspace?: unknown; pages?: unknown; front?: unknown } | null | undefined;
  if (!a || typeof a.workspace !== "string" || !Array.isArray(a.pages)) return null;
  const seen = new Set<string>();
  const pages = a.pages.slice(0, PAGES_AT_ONCE).flatMap((p: { id?: unknown; url?: unknown; title?: unknown } | null) => {
    const url = pageUrl(typeof p?.url === "string" ? p.url : undefined);
    if (!url || typeof p?.id !== "string" || !p.id || seen.has(p.id)) return [];
    seen.add(p.id);
    return [{ id: p.id, url, title: typeof p.title === "string" ? p.title.slice(0, 200) : "" }];
  });
  return pages.length ? { workspace: a.workspace, pages, ...(typeof a.front === "string" ? { front: a.front } : {}) } : null;
}

/**
 * The record to open a tab from. Both lists can have it: the one closed last is right. Of one and the same close, the project's has the
 * better place, and the ring's the whole address.
 */
export function recordOf(id: string, kept: readonly ProjectTab[], ring: readonly ClosedTab[]): ProjectTab | null {
  const mine = kept.find((r) => r.tabId === id), other = ring.find((r) => r.tabId === id && /^https?:/i.test(r.url));
  if (mine && other) return other.closedAt > mine.closedAt ? { ...other, tabId: id } : other.closedAt === mine.closedAt ? { ...mine, url: other.url } : mine;
  return mine ?? (other ? { ...other, tabId: id } : null);
}

export interface PageToOpen { asked: AskedPage; rec: ProjectTab | null }
export interface OpenPlan {
  /** To open, in the order to open them in. */
  open: PageToOpen[];
  /** The tab each page that is open already is in, by the id asked for. */
  there: Map<string, string>;
  /** The asked id of the page to bring to the front, or null to leave the one in front there. */
  front: string | null;
}

/** What opening these pages takes. A page that is open already is only found, never opened twice. */
export function planPages(ask: Pick<PagesAsk, "pages" | "front">, state: Pick<TabsState, "tabs">, kept: readonly ProjectTab[], ring: readonly ClosedTab[]): OpenPlan {
  const there = new Map<string, string>(), byUrl = new Set<string>();
  const ids = new Set(state.tabs.map((t) => t.id));
  const plain = state.tabs.filter((t) => !t.private && !t.agent && !t.peek);
  // The same address in another profile is another page: it has other sign-ins.
  const same = (t: Tab, p: AskedPage, rec: ProjectTab | null) => { const u = pageUrl(t.url); return rec ? (u === pageUrl(rec.url) && (t.profile ?? "") === (rec.profile ?? "")) : u === p.url; };
  const open: PageToOpen[] = [];
  for (const asked of ask.pages) {
    const rec = ids.has(asked.id) ? null : recordOf(asked.id, kept, ring);
    const tab = ids.has(asked.id) ? asked.id : plain.find((t) => same(t, asked, rec))?.id;
    if (tab) { there.set(asked.id, tab); continue; }
    if (!rec) { if (byUrl.has(asked.url)) continue; byUrl.add(asked.url); }
    open.push({ asked, rec });
  }
  const last = open.reduce<PageToOpen | undefined>((best, x) => ((x.rec?.lastActive ?? 0) > (best?.rec?.lastActive ?? 0) ? x : best), open[0]);
  const front = ask.front !== undefined ? ask.pages.find((p) => p.id === ask.front)?.id : last?.asked.id;
  return { open: inPlaceOrder(open), there, front: front ?? null };
}

/**
 * A tab is put right after the nearest one before it that is open, so the ones before it have to be open first: whatever order they
 * were closed in, each finds its neighbour.
 */
function inPlaceOrder(list: readonly PageToOpen[]): PageToOpen[] {
  const byId = new Map(list.map((x) => [x.asked.id, x] as const));
  const out: PageToOpen[] = [], seen = new Set<string>();
  const visit = (x: PageToOpen) => {
    if (seen.has(x.asked.id)) return;
    seen.add(x.asked.id);
    for (const id of [...(x.rec?.before ?? [])].reverse()) { const b = byId.get(id); if (b) visit(b); }
    out.push(x);
  };
  for (const x of [...list].sort((a, b) => (a.rec?.closedAt ?? Infinity) - (b.rec?.closedAt ?? Infinity))) visit(x);
  return out;
}

/** "Opened 6 pages.", and how many were asked for past the most one press opens. */
export function openedWords(n: number, left = 0): string {
  return `Opened ${n} ${n === 1 ? "page" : "pages"}.${left > 0 ? ` ${left} more ${left === 1 ? "is" : "are"} still in the project.` : ""}`;
}
