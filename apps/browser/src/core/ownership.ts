// Which Browser view holds each tab's page. Two views (a pane and a window, two panes) share the tab list through
// storage.kv, but a page can be placed only once: the view that claimed it keeps it, the other shows a "open
// elsewhere" card until the person moves it. Pure functions over the kv value; the heartbeat lives in pages.ts.

export interface Owner { instance: string; at: number; wvId?: string; engine?: string; adapter?: "native" | "offscreen"; loading?: boolean; audible?: boolean; transferring?: boolean }
export type Owners = Record<string, Owner>;
/** A holder that has not refreshed for this long is presumed gone (closed, crashed). */
export const OWNER_TTL = 8000;

const live = (o: Owners, tabId: string, now: number) => {
  const e = o[tabId];
  return e && now - e.at < OWNER_TTL ? e : undefined;
};

/** Instance that holds the tab's page right now, if any. */
export const ownerOf = (o: Owners, tabId: string, now: number): string | null => live(o, tabId, now)?.instance ?? null;

/** True when this instance may place the tab's page (nobody else holds it). */
export const canPlace = (o: Owners, tabId: string, instance: string, now: number): boolean => {
  const e = live(o, tabId, now);
  return !e || e.instance === instance;
};

export const claim = (o: Owners, tabId: string, instance: string, now: number): Owners => ({ ...o, [tabId]: { ...o[tabId], instance, at: now } });

/** Refresh every tab this instance holds; forget stale holders and tabs that no longer exist. */
export function heartbeat(o: Owners, held: string[], instance: string, now: number, existing?: ReadonlySet<string>): Owners {
  const next: Owners = {};
  for (const [id, e] of Object.entries(o)) {
    if (existing && !existing.has(id)) continue;
    if (e.instance === instance) continue; // re-added below if still held
    if (now - e.at < OWNER_TTL) next[id] = e;
  }
  for (const id of held) {
    // someone else claimed it since: leave their claim, the caller sees `lost`
    const other = next[id];
    if (!other) next[id] = { ...o[id], instance, at: now };
  }
  return next;
}

/** Tabs this instance thought it held but another instance now holds. */
export const lostTabs = (o: Owners, held: string[], instance: string, now: number): string[] =>
  held.filter((id) => { const e = live(o, id, now); return !!e && e.instance !== instance; });

export const release = (o: Owners, tabId: string, instance: string): Owners => {
  if (o[tabId]?.instance !== instance) return o;
  const { [tabId]: _g, ...rest } = o;
  return rest;
};
