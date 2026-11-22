// Recently closed tabs (B1b): a small ring buffer kept in storage.kv so Shift+Cmd+T can bring the last one back with its
// address, title, group and scroll position. Pure. Private tabs, agent tabs and the blank start page are never recorded.

export const CLOSED_CAP = 20;

export interface ClosedTab {
  url: string; title: string;
  group?: { id: string; name: string; color: string } | null;
  pinned?: boolean;
  scroll?: { x: number; y: number };
  /** The project profile the tab was in (`project-<key>`): it comes back there, never in another profile. */
  profile?: string;
  closedAt: number;
}

interface Closing {
  url: string; title: string; private: boolean; agent: boolean; pinned: boolean; group?: string | null; profile?: string;
}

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
    out.push({ url: r.url, title: typeof r.title === "string" ? r.title : "", closedAt: Number(r.closedAt) || 0, ...(g ? { group: g } : {}), ...(r.pinned ? { pinned: true } : {}), ...(sc ? { scroll: sc } : {}), ...(typeof r.profile === "string" && /^project-[a-z0-9-]{1,32}$/.test(r.profile) ? { profile: r.profile } : {}) });
  }
  return out.slice(0, CLOSED_CAP);
}
