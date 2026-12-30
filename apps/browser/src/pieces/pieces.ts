// Live pieces, the live half (Labs, core setting `labs.pieces`, off by default; docs/design/live-pieces.md): the kept pieces, taking a
// new one from the page in front, and where each goes. Running one is runPiece.ts; drawing its place is ui/PieceSpot.tsx.
//
// The switch is a core setting the Browser cannot read, so the shell tells every Browser frame (`labs.pieces {on}`,
// ui/shell/src/frame/piecesBrowser.ts). A Browser that never hears it opens no piece.
import { siteOf } from "../core/lookAgain";
import { MARK_ATTRS } from "../core/siteCards";
import { COMMON } from "../core/siteCardScript";
import { KV } from "../core/types";

import { pickElement } from "../elementPop";
import { mini, openBrowserView } from "../mini";
import { evalIn, pages } from "../pages";
import { postShell } from "../shell";
import { tabs, uid } from "../state";
import { MAX_PIECES, MAX_SHOWN, mayBePiece, mayGoOnPage, pieceOf, piecesInSide, piecesOf, piecesOver, type KeptPiece, type Piece, type Place } from "./piece";
import { pieces, piecesLabOn } from "./piecesLab";

export { pieces, piecesLabOn } from "./piecesLab";

const workspaceNow = (): string | undefined => mini.context?.workspace;
let loadedFor: string | undefined | null = null;

/** Whether the pieces of this workspace have been read: until then nobody knows that it has none. */
export const piecesKnown = (): boolean => loadedFor === workspaceNow();

/** Read the kept pieces. Never throws: what can't be read now stays as it is. */
export async function loadPieces(): Promise<void> {
  const workspace = workspaceNow();
  let next: KeptPiece[] = [];
  try { next = piecesOf(await mini.kv.get<unknown>(KV.pieces)); } catch { return; }
  if (workspace !== workspaceNow()) return;
  loadedFor = workspace;
  if (JSON.stringify(next) !== JSON.stringify(pieces.peek())) pieces.value = next;
}

let writes: Promise<unknown> = Promise.resolve();
/** Change what is kept, over what another Browser view may have kept since. False when it could not be saved: nothing changed then. */
function change(fn: (list: KeptPiece[]) => KeptPiece[] | null): Promise<boolean> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await mini.kv.get<unknown>(KV.pieces);
        if (workspace !== workspaceNow()) return false;
        const next = fn(piecesOf(raw));
        if (!next) return false;
        const kept = piecesOver(raw, next);
        const swapped = await mini.kv.compareExchange?.(KV.pieces, raw, kept);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.pieces, kept);
        if (workspace === workspaceNow()) { pieces.value = next; loadedFor = workspace; tellSide(next); }
        return true;
      }
    } catch { /* said by the caller */ }
    return false;
  });
  writes = run;
  return run;
}
/** How many the sidebar has, so the shell knows whether to make room for them. */
const tellSide = (list: readonly KeptPiece[]) => postShell({ type: "pieces", side: piecesInSide(list).length });

/** Only the piece itself, without where it was. */
const bare = (p: Piece): Piece => pieceOf(p) ?? p;
export type PutOutcome = "ok" | "full" | "failed";
/** Put a piece in the sidebar or on a site's page, new or moved from where it was. */
export async function putPiece(p: Piece, place: Place): Promise<PutOutcome> {
  let full = false;
  const ok = await change((list) => {
    const rest = list.filter((x) => x.id !== p.id);
    const there = rest.filter((x) => (place.in === "side" ? x.place.in === "side" : x.place.in === "page" && x.place.site === place.site)).length;
    if (rest.length >= MAX_PIECES || there >= MAX_SHOWN) { full = true; return null; }
    const at = list.findIndex((x) => x.id === p.id), row: KeptPiece = { ...bare(p), place };
    return at < 0 ? [...rest, row] : list.map((x) => (x.id === p.id ? row : x));
  });
  return ok ? "ok" : full ? "full" : "failed";
}
/** Take one away. Answers it, with its place, so that Undo can put it back. */
export async function dropPiece(id: string): Promise<{ piece: KeptPiece; at: number } | null> {
  let was: { piece: KeptPiece; at: number } | null = null;
  const ok = await change((list) => { const at = list.findIndex((x) => x.id === id), piece = list[at]; was = piece ? { piece, at } : null; return !piece ? null : list.filter((x) => x.id !== id); });
  return ok ? was : null;
}
export const restorePiece = (was: { piece: KeptPiece; at: number }): Promise<boolean> =>
  change((list) => (list.some((x) => x.id === was.piece.id) || list.length >= MAX_PIECES ? null : [...list.slice(0, was.at), was.piece, ...list.slice(was.at)]));

/** The window of its own: its window carries the piece, so nothing is kept. */
export const openPieceWindow = (p: Piece): void => openBrowserView({ view: "pieces", slot: "window", newInstance: true, params: { piece: bare(p) } });

// ---------------------------------------------------------------- taking one from a page

/** What a picked place is: its size, a name for it, the site's own mark, and whether it holds a password or card field. */
export function pieceAtScript(selector: string): string {
  return `(function(sel){
  try {${COMMON}
  var el = document.querySelector(sel); if (!el) return null;
  var r = el.getBoundingClientRect(), ATTRS = ${JSON.stringify(MARK_ATTRS)}, mark = null, tag = el.localName;
  for (var i = 0; i < ATTRS.length && !mark; i++) { var v = el.getAttribute(ATTRS[i]); if (v && v.length <= 100 && withMark({ tag: tag, attr: ATTRS[i], value: v }).length === 1) mark = { tag: tag, attr: ATTRS[i], value: v }; }
  var of = function(n){ return n ? cut(n.getAttribute("aria-label") || n.getAttribute("placeholder") || n.getAttribute("title") || n.getAttribute("alt") || "", 60).replace(/\\s+/g, " ").trim() : ""; };
  var head = el.querySelector("h1,h2,h3,h4,legend,caption"), SECRET = "input[type=password],input[autocomplete^=cc-],input[autocomplete=one-time-code]";
  return { w: r.width, h: r.height, name: of(el) || (head && textOf(head, 60)) || of(el.querySelector("input,textarea,[role=combobox],video,iframe,img")), mark: mark, secret: el.matches(SECRET) || !!el.querySelector(SECRET) };
  } catch (e) { return null; }
})(${JSON.stringify(selector).replace(/</g, "\\u003c")})`;
}

export type TakeOutcome = { state: "taken"; piece: Piece } | { state: "cancelled" | "unavailable" | "secret" | "never" };
/** Let the person pick a part of this tab's page. */
export async function takePiece(tabId: string): Promise<TakeOutcome> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || tab.private || tab.agent) return { state: "unavailable" };
  if (!mayBePiece(tab.url)) return { state: "never" };
  const pick = await pickElement(tabId, { tip: "Click the part to use · or use the arrow keys and Enter · Esc to cancel" });
  if (pick.state !== "picked") return pick;
  const raw = await evalIn<{ w?: unknown; h?: unknown; name?: unknown; mark?: unknown; secret?: unknown } | null>(tabId, pieceAtScript(pick.selector)).catch(() => null);
  if (!raw) return { state: "unavailable" };
  if (raw.secret === true) return { state: "secret" };
  const engine = pages.peek()[tabId]?.engine, name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "";
  const piece = pieceOf({
    id: uid("piece"), name: name || siteOf(pick.url) || "Piece", url: pick.url, find: { path: pick.selector, ...(raw.mark ? { mark: raw.mark } : {}) },
    size: { w: raw.w, h: raw.h }, ...(tab.profile ? { profile: tab.profile } : {}), ...(engine ? { engine } : {}),
  });
  return piece ? { state: "taken", piece } : { state: "unavailable" };
}

/** The sites a piece may be put on: the open tabs' own, the newest first, without the piece's own site and the ones that stay out. */
export function sitesForPiece(p: Piece): { site: string; title: string; url: string }[] {
  const own = siteOf(p.url), out: { site: string; title: string; url: string }[] = [];
  if (!mayGoOnPage(p.url)) return out;
  for (const t of [...tabs.value.tabs].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))) {
    const site = t.private || t.agent ? null : siteOf(t.url);
    if (site && site !== own && mayGoOnPage(t.url) && !out.some((o) => o.site === site)) out.push({ site, title: t.title || site, url: t.url });
  }
  return out.slice(0, 12);
}

// ---------------------------------------------------------------- keeping up

/** While the switch is on: read the kept pieces, and again when another view changes them: a piece's own window can only tell its own
 *  shell, so the main window hears from here that the sidebar has one more. */
export function startPieces(): () => void {
  const tell = () => { if (piecesKnown()) tellSide(pieces.peek()); };
  let on = false;
  const stops = [
    piecesLabOn.subscribe((v) => { if (v === on) return; on = v; if (v) void loadPieces().then(tell); else { pieces.value = []; loadedFor = null; } }),
    mini.on("storage.changed", (e: { appId?: string; workspace?: string; key?: string } | undefined) => {
      if (on && (e?.appId === undefined || e.appId === mini.app.id) && e?.key === KV.pieces && (e.workspace === undefined || e.workspace === workspaceNow())) void loadPieces().then(() => tellSide(pieces.peek()));
    }),
    mini.on("context", () => { if (on && loadedFor !== workspaceNow()) { pieces.value = []; void loadPieces().then(tell); } }),
  ];
  return () => { for (const s of stops) s(); };
}
/** Tests: start over. */
export function resetPiecesForTests(): void { loadedFor = null; writes = Promise.resolve(); pieces.value = []; piecesLabOn.value = false; }
