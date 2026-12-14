// BRW-06: zoom remembered per site. The store maps a site (its host name, as the layout store keys it) to a zoom factor;
// 100% is the absence of an entry, so Reset (⌘0, the zoom chip) forgets the site. Private and agent tabs neither read nor
// write it: a private tab leaves nothing behind, and the agent sees a page as it is. Pure functions; the store is siteZoom.ts.
import { siteKey } from "../siteLayout";
import { ZOOM_MAX, ZOOM_MIN } from "./typeset";

/** Host name (with a non-default port) → zoom factor, oldest entry first. */
export type SiteZooms = Record<string, number>;

/** The most sites kept; the oldest change goes first. */
export const SITE_ZOOM_MAX = 500;

/** A factor as `setZoom` keeps it: whole percent, 30 to 300. */
export const cleanZoom = (f: number): number => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(f * 100) / 100));

/** What was stored, with anything unusable left out (a key the Browser would never make, a factor out of range). */
export function parseSiteZooms(raw: unknown): SiteZooms {
  const out: SiteZooms = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "number" || !Number.isFinite(v) || (siteKey(`https://${k}/`) !== k && siteKey(`http://${k}/`) !== k)) continue;
    const f = cleanZoom(v);
    if (f !== 1) out[k] = f;
  }
  return out;
}

/** The zoom a page at `url` opens at: the site's remembered factor, else 100%. */
export function zoomForUrl(map: SiteZooms, url: string | null | undefined): number {
  const k = siteKey(url);
  return (k && map[k]) || 1;
}

/** The store with `url`'s site at `factor` (100% forgets it), the change moved to the newest place and the oldest trimmed. */
export function withSiteZoom(map: SiteZooms, url: string | null | undefined, factor: number): SiteZooms {
  const k = siteKey(url);
  return k ? withSiteZoomKey(map, k, factor) : map;
}

/** Merge an already-canonical site key without normalizing its port against a URL scheme. */
export function withSiteZoomKey(map: SiteZooms, k: string, factor: number): SiteZooms {
  const f = cleanZoom(factor);
  if (map[k] === f || (f === 1 && !(k in map))) return map;
  const { [k]: _old, ...rest } = map;
  if (f === 1) return rest;
  const entries = Object.entries(rest);
  const drop = Math.max(0, entries.length + 1 - SITE_ZOOM_MAX);
  const next: SiteZooms = {};
  for (const [key, value] of entries.slice(drop)) next[key] = value;
  next[k] = f;
  return next;
}

/** Which tabs remember zoom per site: ordinary ones. */
export const tabKeepsSiteZoom = (t: { private: boolean; agent: boolean } | undefined | null): boolean => !!t && !t.private && !t.agent;
