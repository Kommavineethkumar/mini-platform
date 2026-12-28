// A page of an app as it goes to a team and comes from it (docs/design/builder-team-apps.md). It can be larger than one entry of a room,
// so it goes in pieces, and whoever names it says how many there are and what they add up to: half a page is never shown. What comes back was
// written by someone else, and is cleaned like every page before it is.
import type { CollabRoom } from "@mini/sdk";
import type { AppHeader } from "./app/format";
import { MAX_SOURCE_BYTES, reviveHeader, snapshotSha } from "./app/history";
import { sanitize } from "./app/sanitize";
import type { TeamVersion } from "./teamPicks";
import { isRecord } from "./teamText";

/** At most four bytes for each character this side of the entry limit, once written as JSON inside JSON. */
export const PIECE_CHARS = 20_000;
const MAX_PIECES = 24;
export const ENTRY_MOST = 64 * 1024;
/** How long a page may take to arrive before the person is told that it did not. */
const PAGE_WAIT_MS = 12_000;

/** What the team gets: the page and the header it was made with, never the chat, the versions or anything kept in the app. */
export interface TeamPage { header: AppHeader; html: string }
export interface SentPage extends TeamVersion { sum: string; pieces: number }
export interface Piece { v: 1; t: string }

const SHA = /^[0-9a-f]{64}$/;
export const isSha = (v: unknown): v is string => typeof v === "string" && SHA.test(v);
export const readNumber = (raw: unknown): number => (typeof raw === "number" && Number.isInteger(raw) && raw > 0 && raw < 100_000 ? raw : 1);

/** Which page a card means: its version, and what its pieces add up to. */
export function readSent(raw: unknown): SentPage | undefined {
  if (!isRecord(raw)) return undefined;
  const { number, version, sum, pieces } = raw;
  if (!isSha(version) || !isSha(sum)) return undefined;
  if (typeof pieces !== "number" || !Number.isInteger(pieces) || pieces < 1 || pieces > MAX_PIECES) return undefined;
  return { number: readNumber(number), version, sum, pieces };
}
export const isPiece = (v: unknown): v is Piece => isRecord(v) && v.v === 1 && typeof v.t === "string";
export const pieceProblem = (_id: string, v: unknown): string | null => (isPiece(v) ? null : "not a piece of a page");

/** The page as it travels, in pieces small enough for one entry each. No piece ends in the middle of a character: a half one cannot be stored. */
export function pagePieces(page: TeamPage): string[] {
  const text = JSON.stringify({ v: 1, header: page.header, html: page.html });
  const out: string[] = [];
  for (let i = 0; i < text.length;) {
    let end = Math.min(text.length, i + PIECE_CHARS);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end -= 1;
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}
/** A page from its pieces, cleaned the way Builder cleans every page before it is shown; undefined when it is not one. */
export function readPage(text: string): TeamPage | undefined {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return undefined; }
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.html !== "string" || !raw.html.trim()) return undefined;
  if (new TextEncoder().encode(raw.html).length > MAX_SOURCE_BYTES) return undefined;
  const header = reviveHeader(raw.header);
  return header ? { header, html: sanitize(raw.html).html } : undefined;
}
/** The page that `sent` names, once every piece of it is here; `by` is who has to have written them. */
export async function wholePage(piece: (i: number) => { by: string; value: { t: string } } | undefined, sent: Pick<SentPage, "sum" | "pieces">, by: string): Promise<TeamPage | undefined> {
  const parts = Array.from({ length: sent.pieces }, (_, i) => piece(i));
  if (parts.some((p) => !p || p.by !== by)) return undefined;
  const text = parts.map((p) => p?.value.t ?? "").join("");
  return (await snapshotSha(text)) === sent.sum ? readPage(text) : undefined;
}

/** A version on its way: its pieces, and what they add up to. */
export async function sent({ number, page }: { number: number; page: TeamPage }): Promise<Omit<SentPage, "pieces"> & { pieces: string[] }> {
  const pieces = pagePieces(page);
  if (pieces.length > MAX_PIECES) throw new Error("This app is too big to show to your team.");
  return { number, version: await snapshotSha(page.html), sum: await snapshotSha(pieces.join("")), pieces };
}

interface Loading { readonly status: CollabRoom<unknown, unknown>["status"]; subscribe(type: "status", f: () => void): () => void }
/** Once the room has heard from the team, or knows that it cannot. */
export function loaded(room: Loading): Promise<void> {
  return new Promise((done) => {
    const settled = () => room.status !== "loading";
    if (settled()) { done(); return; }
    const end = () => { clearTimeout(timer); off(); done(); };
    const timer = setTimeout(end, PAGE_WAIT_MS);
    const off = room.subscribe("status", () => { if (settled()) end(); });
  });
}
