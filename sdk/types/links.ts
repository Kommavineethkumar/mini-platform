// "Went to" (CONTRACT § 3.8, labs): what was sent from an item with a hand-off, as the shell remembers it on this device. An app may ask
// for the ones of its own items only (`mini.links.of(back)`) and have one opened. Shared by `@mini/sdk` and the shell, which checks
// every message with these.

/** One place an item went: the app by name, the kind of thing made there when that is known ("task"), and when. */
export interface WentTo { app: string; kind?: string; at: number }
/** App → shell `links.of {id, ids}`: the ids in the item's own way back (`backIds`), never its words. */
export interface LinksAsk { id: string; ids: string[] }
/** Shell → app `links.result {re, links}`. `handle` names one for `links.open {handle}`; it says nothing and ends with the frame. */
export interface LinkAnswer extends WentTo { handle: string }

export const LINK_IDS_MAX = 6, LINK_ID_MAX = 200;
const HANDLE = /^[a-z0-9-]{8,64}$/i;
/** View params that say where in the item to look, not which item it is: they change while the item stays the same. */
const NOT_THE_ITEM = new Set(["day", "date", "line", "column", "hash", "page", "quote", "scroll", "tab", "panel", "mode"]);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The ids a way back names its item with: its plain text and number params, sorted, without the ones that only say where to look. */
export function backIds(back: unknown): string[] {
  if (!isRecord(back) || !isRecord(back.params)) return [];
  const ids = Object.entries(back.params).flatMap(([k, v]) => {
    const id = typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.trim() : "";
    return id && id.length <= LINK_ID_MAX && !NOT_THE_ITEM.has(k) ? [id] : [];
  });
  return [...new Set(ids)].sort().slice(0, LINK_IDS_MAX);
}

/** `links.of`, or null: it needs its id and one to `LINK_IDS_MAX` ids that are plain text. */
export function parseLinksOf(id: unknown, raw: unknown): LinksAsk | null {
  if (typeof id !== "string" || !id || id.length > 100 || !isRecord(raw) || !Array.isArray(raw.ids)) return null;
  const ids = raw.ids;
  if (!ids.length || ids.length > LINK_IDS_MAX || !ids.every((v) => typeof v === "string" && !!v.trim() && v.length <= LINK_ID_MAX)) return null;
  return { id, ids: ids as string[] };
}

/** `links.open`: the handle, or null when it does not look like one. */
export const parseLinkOpen = (raw: unknown): string | null => (isRecord(raw) && typeof raw.handle === "string" && HANDLE.test(raw.handle) ? raw.handle : null);

/** `links.result` as the app gets it: anything that is not one is left out. */
export function parseLinkAnswers(raw: unknown): LinkAnswer[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((l) => (isRecord(l) && typeof l.app === "string" && l.app && typeof l.at === "number" && typeof l.handle === "string" && HANDLE.test(l.handle)
    ? [{ app: l.app, at: l.at, handle: l.handle, ...(typeof l.kind === "string" && l.kind ? { kind: l.kind } : {}) }] : []));
}
