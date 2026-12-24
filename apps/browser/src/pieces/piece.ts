// PROOF, not a feature (docs/design/live-pieces.md): a working part of one web page, used somewhere else in Mini. Nothing imports
// this folder but its own tests. The pure half: what is kept, how a piece fits its place, and what happens when it would leave
// its page.
import { type PartMark, MARK_ATTRS } from "../core/siteCards";
import { validSelector } from "../elementView";
import { isWebUrl } from "../core/url";

/** What Mini keeps for a piece: an address and a place in the page. Never what the page says or what is typed in it. */
export interface Piece { id: string; name: string; url: string; find: { path: string; mark?: PartMark } }

export interface Size { w: number; h: number }
export interface Box extends Size { x: number; y: number }

/** Read a kept piece strictly: anything malformed is no piece. */
export function pieceOf(v: unknown): Piece | null {
  const p = v as Partial<Piece> | null;
  if (!p || typeof p !== "object" || typeof p.id !== "string" || !/^[\w-]{1,60}$/.test(p.id) || typeof p.name !== "string") return null;
  if (typeof p.url !== "string" || !isWebUrl(p.url) || !p.find || !validSelector(p.find.path)) return null;
  const m = p.find.mark;
  if (m !== undefined && (typeof m.tag !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(m.tag) || !MARK_ATTRS.some((a) => a === m.attr) || typeof m.value !== "string" || !m.value || m.value.length > 100)) return null;
  return { id: p.id, name: p.name.slice(0, 80), url: p.url, find: { path: p.find.path, ...(m ? { mark: { tag: m.tag, attr: m.attr, value: m.value } } : {}) } };
}

/** Text smaller than this share of its size is no longer comfortable to read: the piece scrolls sideways instead. */
export const SMALLEST = 0.7;
/**
 * A piece in a place `room` wide. The page has already laid itself out at that width, and `needs` is what the part still takes:
 * one that fits is left alone, a wider one is drawn smaller, down to `SMALLEST`, and past that it scrolls.
 */
export function fitWidth(needs: number, room: number): { zoom: number; scrolls: boolean } {
  if (!(needs > 0) || !(room > 0) || needs <= room) return { zoom: 1, scrolls: false };
  const zoom = room / needs;
  return zoom >= SMALLEST ? { zoom, scrolls: false } : { zoom: SMALLEST, scrolls: true };
}

/**
 * Where a piece is drawn while something of it is open (suggestions, a menu, a calendar). At rest it keeps its own box; open, it
 * grows over the page below, or above when there is more room there, and never past `area`. `rest` doesn't change, so nothing
 * around it moves.
 */
export function grown(rest: Box, wants: Size, area: Box): Box {
  const w = Math.min(Math.max(rest.w, wants.w), area.w), x = Math.max(area.x, Math.min(rest.x, area.x + area.w - w));
  const below = area.y + area.h - rest.y, above = rest.y + rest.h - area.y;
  if (wants.h <= below || below >= above) return { x, y: rest.y, w, h: Math.max(rest.h, Math.min(wants.h, below)) };
  const h = Math.max(rest.h, Math.min(wants.h, above));
  return { x, y: rest.y + rest.h - h, w, h };
}

/** The same document, whatever its fragment: a page that only moved inside itself has not left. */
const samePage = (a: string, b: string) => a.split("#")[0] === b.split("#")[0];

/**
 * A piece's page went to `url`. `stay`: it is still its page. `tab`: the page itself becomes an ordinary tab, as it is now and
 * without loading again (so nothing sent twice), and the piece opens afresh on its own page.
 */
export const afterGoing = (piece: Piece, url: string): "stay" | "tab" => (samePage(piece.url, url) ? "stay" : "tab");
