// Live pieces (Labs, core setting `labs.pieces`, off by default; docs/design/live-pieces.md): a working part of one web page, used in
// a window of its own, in the sidebar or on another site's page. This is the pure half: what is kept, which pages stay out, and how
// a piece fits its place.
import { oddRows } from "../core/unread";
import { onNeverList, siteOf } from "../core/lookAgain";
import { type PartMark, MARK_ATTRS } from "../core/siteCards";
import { isWebUrl } from "../core/url";
import { validSelector } from "../elementView";

export interface Size { w: number; h: number }
export interface Box extends Size { x: number; y: number }

/** Where a kept piece is. A piece in a window of its own is not kept: its window carries it. */
export type Place = { in: "side" } | { in: "page"; site: string; edge: "top" | "bottom"; /** Only the page at this address, not the whole site. */ url?: string };
/** What Mini keeps for a piece: an address and a place in the page. Never what the page says or what is typed in it. */
export interface Piece {
  id: string; name: string; url: string;
  find: { path: string; mark?: PartMark };
  /** Its size when it was picked. */
  size: Size;
  /** The profile of the tab it was picked in, and the way of browsing its sign-in comes from. */
  profile?: string; engine?: string;
}
export interface KeptPiece extends Piece { place: Place }

/** At most this many kept, and this many in the sidebar or on one page: each awake one is a whole page. */
export const MAX_PIECES = 12;
export const MAX_SHOWN = 4;

const SITE = /^[a-z0-9.\-[\]:]{1,253}$/;
const side = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(24, Math.min(2000, Math.round(v))) : or);

/** Read a piece strictly: anything malformed is no piece. */
export function pieceOf(v: unknown): Piece | null {
  const p = v as Partial<Piece> | null;
  if (!p || typeof p !== "object" || typeof p.id !== "string" || !/^[\w-]{1,60}$/.test(p.id) || typeof p.name !== "string") return null;
  if (typeof p.url !== "string" || p.url.length > 8192 || !isWebUrl(p.url) || !p.find || !validSelector(p.find.path)) return null;
  const m = p.find.mark;
  if (m !== undefined && (typeof m.tag !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(m.tag) || !MARK_ATTRS.some((a) => a === m.attr) || typeof m.value !== "string" || !m.value || m.value.length > 100)) return null;
  const word = (x: unknown) => (typeof x === "string" && /^[\w.:-]{1,80}$/.test(x) ? x : undefined), profile = word(p.profile), engine = word(p.engine);
  // A profile that can't be read would sign the piece in as someone else.
  if (p.profile !== undefined && !profile) return null;
  return {
    id: p.id, name: p.name.slice(0, 80), url: p.url, find: { path: p.find.path, ...(m ? { mark: { tag: m.tag, attr: m.attr, value: m.value } } : {}) },
    size: { w: side(p.size?.w, 320), h: side(p.size?.h, 80) }, ...(profile ? { profile } : {}), ...(engine ? { engine } : {}),
  };
}
function placeOf(v: unknown): Place | null {
  const p = v as { in?: unknown; site?: unknown; edge?: unknown; url?: unknown } | null;
  if (p?.in === "side") return { in: "side" };
  if (p?.in !== "page" || typeof p.site !== "string" || !SITE.test(p.site)) return null;
  return { in: "page", site: p.site, edge: p.edge === "bottom" ? "bottom" : "top", ...(typeof p.url === "string" && isWebUrl(p.url) && siteOf(p.url) === p.site ? { url: p.url } : {}) };
}
/** The kept pieces, read strictly: the first `MAX_PIECES` that are whole, one for each id. */
export function piecesOf(v: unknown): KeptPiece[] {
  const out: KeptPiece[] = [];
  for (const row of Array.isArray(v) ? v : []) {
    const p = pieceOf(row), place = placeOf((row as { place?: unknown } | null)?.place);
    if (p && place && out.length < MAX_PIECES && !out.some((o) => o.id === p.id)) out.push({ ...p, place });
  }
  return out;
}

/** `next` as it is stored: with the rows of the stored value that cannot be read behind it, so that no change takes them away. */
export const piecesOver = (raw: unknown, next: KeptPiece[]): KeptPiece[] =>
  [...next, ...oddRows(raw, (row) => !!pieceOf(row) && !!placeOf((row as { place?: unknown }).place), "The kept pieces") as KeptPiece[]];

// ---------------------------------------------------------------- which pages

/** The mail and health pages among the ones Mini never keeps (core/lookAgain.ts): those may be a piece, but only the person sees it. */
const MAIL_OR_HEALTH: readonly string[] = [
  "mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.yahoo.com", "mail.aol.com", "mail.proton.me", "mail.zoho.com",
  "mail.zoho.eu", "fastmail.com", "hey.com", "mychart.com", "zocdoc.com", "doctolib.fr", "doctolib.de", "onemedical.com", "teladoc.com",
];
/** Whether a part of this page may be a piece: never one of a bank, a payment service, a sign-in or a password manager. */
export function mayBePiece(url: string): boolean {
  if (!isWebUrl(url)) return false;
  const site = siteOf(url);
  return !onNeverList(url) || (!!site && MAIL_OR_HEALTH.some((e) => site === e || site.endsWith(`.${e}`)));
}
/** Mail and health may be a window or in the sidebar, but not on top of another site's page. */
export const mayGoOnPage = (url: string): boolean => isWebUrl(url) && !onNeverList(url);

const plain = (url: string) => url.replace(/#.*$/s, "");
/** The pieces that sit on a page. Never on a page of the never-list: a bank's page stays the bank's. */
export function piecesOn(list: readonly KeptPiece[], url: string): KeptPiece[] {
  const site = siteOf(url);
  if (!site || onNeverList(url)) return [];
  return list.filter((p) => p.place.in === "page" && p.place.site === site && (!p.place.url || plain(p.place.url) === plain(url)) && mayGoOnPage(p.url)).slice(0, MAX_SHOWN);
}
export const piecesInSide = (list: readonly KeptPiece[]): KeptPiece[] => list.filter((p) => p.place.in === "side").slice(0, MAX_SHOWN);

// ---------------------------------------------------------------- fitting

/** Text smaller than this share of its size is no longer comfortable to read: the piece scrolls sideways instead. */
export const SMALLEST = 0.7;
/** A part that still needs `needs` in a place `room` wide is drawn smaller, down to `SMALLEST`; past that it scrolls. */
export function fitWidth(needs: number, room: number): number {
  if (!(needs > 0) || !(room > 0) || needs <= room + 1) return 1;
  return Math.max(SMALLEST, Math.floor((room / needs) * 100) / 100);
}

/**
 * Where a piece is drawn while something of it is open (suggestions, a menu, a calendar). It grows over what is below it; with too
 * little room there it moves up, just enough, and never past `area`. What is around it doesn't move.
 */
export function grown(rest: Box, height: number, area: Box): Box {
  const h = Math.max(rest.h, Math.min(height, area.h));
  return { x: rest.x, w: rest.w, h, y: Math.max(area.y, Math.min(rest.y, area.y + area.h - h)) };
}
