// Recently closed tabs (B1b): a small ring buffer kept in storage.kv so Shift+Cmd+T can bring the last one back with its
// address, title, group and scroll position. Pure. Private tabs, agent tabs and the blank start page are never recorded.
// The same ring is what the core sidebar lists as today's closed tabs (flows TAB-33 and TAB-11): each is published as a
// `closed:` entry, and reopening one from there takes it out of the ring the way Shift+Cmd+T does (`takeClosed`).

export const CLOSED_CAP = 20;

export interface ClosedTab {
  url: string; title: string;
  group?: { id: string; name: string; color: string } | null;
  pinned?: boolean;
  scroll?: { x: number; y: number };
  /** The project profile the tab was in (`project-<key>`): it comes back there, never in another profile. */
  profile?: string;
  /** When the tab was opened (ms), so the sidebar's time ribbon can say it was open at an hour. Absent in older records. */
  openedAt?: number;
  closedAt: number;
}

interface Closing {
  url: string; title: string; private: boolean; agent: boolean; pinned: boolean; group?: string | null; profile?: string; openedAt?: number;
}

const validOpened = (t: unknown, closedAt: number): t is number => typeof t === "number" && Number.isFinite(t) && t > 0 && t <= closedAt;

/** The record for a tab being closed, or null when it must not be remembered. */
export function closedEntry(t: Closing, groups: readonly { id: string; name: string; color: string }[], scroll: { x: number; y: number } | undefined, now: number): ClosedTab | null {
  if (t.private || t.agent) return null;
  if (!t.url || t.url === "about:blank" || t.url === "mini://newtab") return null;
  const g = t.group ? groups.find((x) => x.id === t.group) : undefined;
  return {
    url: t.url, title: t.title.slice(0, 200), closedAt: now,
    ...(g ? { group: { id: g.id, name: g.name, color: g.color } } : {}),
    ...(t.pinned ? { pinned: true } : {}),
    ...(t.profile ? { profile: t.profile } : {}),
    ...(validOpened(t.openedAt, now) ? { openedAt: t.openedAt } : {}),
    ...(scroll && (scroll.x || scroll.y) ? { scroll: { x: Math.round(scroll.x), y: Math.round(scroll.y) } } : {}),
  };
}

/** Newest first; the oldest fall off past `CLOSED_CAP`. Closing the same address twice in a row keeps one entry. */
export function pushClosed(list: readonly ClosedTab[], e: ClosedTab): ClosedTab[] {
  const rest = list[0]?.url === e.url ? list.slice(1) : list;
  return [e, ...rest].slice(0, CLOSED_CAP);
}

export function popClosed(list: readonly ClosedTab[]): { entry: ClosedTab | null; rest: ClosedTab[] } {
  return { entry: list[0] ?? null, rest: list.slice(1) };
}

/** Whatever storage holds, as a safe list (a bad entry is dropped, not thrown on). */
export function readClosed(raw: unknown): ClosedTab[] {
  if (!Array.isArray(raw)) return [];
  const out: ClosedTab[] = [];
  for (const r of raw as Record<string, any>[]) {
    if (!r || typeof r.url !== "string" || !/^(https?:|mini:)/i.test(r.url)) continue;
    const g = r.group && typeof r.group.id === "string" && typeof r.group.name === "string" ? { id: r.group.id, name: r.group.name.slice(0, 60), color: typeof r.group.color === "string" ? r.group.color : "#2f6fe4" } : undefined;
    const sc = r.scroll && Number.isFinite(r.scroll.x) && Number.isFinite(r.scroll.y) ? { x: r.scroll.x, y: r.scroll.y } : undefined;
    out.push({ url: r.url, title: typeof r.title === "string" ? r.title : "", closedAt: Number(r.closedAt) || 0, ...(g ? { group: g } : {}), ...(r.pinned ? { pinned: true } : {}), ...(sc ? { scroll: sc } : {}), ...(typeof r.profile === "string" && /^project-[a-z0-9-]{1,32}$/.test(r.profile) ? { profile: r.profile } : {}), ...(validOpened(r.openedAt, Number(r.closedAt) || 0) ? { openedAt: r.openedAt } : {}) });
  }
  return out.slice(0, CLOSED_CAP);
}

// ---------------------------------------------------------------- in the core sidebar (TAB-33, TAB-11)

/** The id prefix of a closed tab's sidebar entry. Never the id of a live tab (those come from `uid("t")`). */
export const CLOSED_ID = "closed:";
export const isClosedId = (id: unknown): id is string => typeof id === "string" && id.startsWith(CLOSED_ID);

/** A short stable hash of an address, so an entry's id stays the same publish after publish. */
function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}

/** One sidebar id per record, in the list's order: `closed:<closedAt>:<hash of the address>`, unique within the list. */
export function closedIds(list: readonly ClosedTab[]): string[] {
  const seen = new Set<string>();
  return list.map((e) => {
    const base = `${CLOSED_ID}${Math.max(0, Math.round(e.closedAt)).toString(36)}:${hash(e.url)}`;
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}:${n}`;
    seen.add(id);
    return id;
  });
}

/** Start of the local day `t` falls on. */
export const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** The records closed today (local time), newest first, each with its sidebar id. */
export function closedToday(list: readonly ClosedTab[], now: number): { id: string; tab: ClosedTab }[] {
  const ids = closedIds(list);
  const from = dayStart(now);
  return list.map((tab, i) => ({ id: ids[i] ?? "", tab })).filter((x) => x.id && x.tab.closedAt >= from && x.tab.closedAt <= now);
}

/**
 * Take the records with these sidebar ids out of the ring (one reopen each, like Shift+Cmd+T's pop). `taken` keeps the
 * ring's order (newest first); an id that is not in the ring any more is skipped, so a second press reopens nothing twice.
 */
export function takeClosed(list: readonly ClosedTab[], ids: readonly string[]): { taken: ClosedTab[]; rest: ClosedTab[] } {
  const want = new Set(ids);
  const all = closedIds(list);
  const taken: ClosedTab[] = [], rest: ClosedTab[] = [];
  list.forEach((e, i) => { (want.has(all[i] ?? "") ? taken : rest).push(e); });
  return { taken, rest };
}
