// Runs one piece (docs/design/live-pieces.md): opens its page, keeps it over its place, follows its size, and hands on where a press
// in it leads. The page is not a tab: it has no history, no agent reaches it and no other app hears of it. The page a piece lies on
// is told nothing, runs nothing for it and is not changed.
import type { WebviewEvent } from "../webview";
import { fitWidth, grown, SMALLEST, type Box, type Piece } from "./piece";
import { PIECE_STATE, pieceCap, pieceScript, readPieceState } from "./pieceScript";

/** The page operations a piece uses: the Browser's own `wv` (webview.ts) has them, so it needs no new permission. */
export interface PageOps {
  create(a: { url: string; bounds: Box; visible: boolean; engine: string; project?: string; thirdPartyCookies?: "allow" | "block" }): Promise<{ id: string }>;
  navigate(id: string, url: string): Promise<unknown>;
  eval(id: string, script: string): Promise<unknown>;
  setBounds(id: string, b: Box): Promise<unknown>;
  show(id: string, o?: { front?: boolean }): Promise<unknown>;
  hide(id: string): Promise<unknown>;
  zoom(id: string, factor: number): Promise<unknown>;
  close(id: string): Promise<unknown>;
  capture(id: string, a: { format: "jpeg"; quality: number }): Promise<{ png?: string; data?: string; dataUrl?: string; mime?: string }>;
  syncCookies(from: string, to: string, store: string): Promise<unknown>;
  answerPermission(id: string, requestId: string, allow: boolean): Promise<unknown>;
  answerAuth(id: string, requestId: string, a: { cancel: boolean }): Promise<unknown>;
  answerDialog(id: string, requestId: string, accept: boolean): Promise<unknown>;
  answerFileChooser(id: string, requestId: string, a: { cancel: true }): Promise<unknown>;
  answerDownload(id: string, downloadId: string, allow: boolean): Promise<unknown>;
  onEvent(fn: (e: WebviewEvent) => void): () => void;
}
/** Built into every desktop, so one piece can always lie over any page. A piece of a page in another engine brings its sign-in along. */
export const PIECE_ENGINE = "system";
/** Unused and unchanged for this long, a piece lets its page go and shows a picture of it until it is pressed. */
export const SLEEP_AFTER_MS = 10 * 60_000;
/** A press is what left the page when it was this recent. */
const PRESSED_MS = 10_000;
const NEAR_MS = 120, AWAY_MS = 500, HIDDEN_MS = 30_000;

export type PieceNow =
  | { is: "opening" }
  | { is: "shown"; /** The height it takes now, of which `rest` is its own: the rest opened under a press. */ height: number; rest: number }
  | { is: "asleep"; picture: string; rest: number }
  | { is: "missing" } | { is: "secret" } | { is: "failed" };

export interface PieceRun {
  piece: Piece;
  /** Its place in the window, the height it may have there, and the room it may grow into. Null: it has no place now. */
  place(): { at: Omit<Box, "h">; most: number; area: Box } | null;
  open(url: string): void;
  tell(now: PieceNow): void;
  /** The page asked for something a piece can't answer, like the microphone or a file. */
  refused?(what: "permission" | "sign-in" | "file" | "download"): void;
  cookies?: "allow" | "block";
  /** The key of the project profile it was picked in, and the name of that profile's cookie store. */
  project?: string; store?: string;
}
export interface RunningPiece {
  /** Its place moved or changed size. */
  placed(): void;
  /** Whether it may be seen: not under a menu, in a hidden view or while Mini is locked. */
  seen(on: boolean): void;
  /** Another page was made or shown in the window: this one goes back on top. */
  front(): void;
  wake(): void;
  close(): void;
  readonly pageId: string;
}

export function runPiece(ops: PageOps, o: PieceRun): RunningPiece {
  let id = "", over = false, seen = true, shown = false, now: PieceNow = { is: "opening" }, drawn = "", rest = o.piece.size.h, want = rest, zoom = 1, width = 0, capped = false, last = Number.POSITIVE_INFINITY, was = "";
  let timer: ReturnType<typeof setTimeout> | undefined, making = 0;
  /** No picture could be taken of it: it stays awake at least until then. */
  let awake = 0;
  const quiet = (p: Promise<unknown>) => void p.catch(() => {});
  const tell = (next: PieceNow) => { const k = JSON.stringify(next); if (k !== was) { was = k; now = next; o.tell(next); } };
  const later = (ms: number) => { clearTimeout(timer); if (!over) timer = setTimeout(() => void look(), ms); };

  async function make() {
    const mine = ++making, at = o.place();
    zoom = 1; drawn = ""; shown = false; last = Number.POSITIVE_INFINITY;
    tell({ is: "opening" });
    if (!at) { later(AWAY_MS); return; }
    const p = o.piece;
    // A tab in another engine keeps its sign-ins there: the piece starts with what that engine has now.
    if (p.engine && p.engine !== PIECE_ENGINE) await ops.syncCookies(p.engine, PIECE_ENGINE, o.store ?? "personal").catch(() => {});
    if (over || mine !== making) return;
    let made: { id: string };
    // Out of sight until only the part shows, so the whole page never flashes in its place.
    try { made = await ops.create({ url: p.url, bounds: { ...at.at, h: Math.min(rest, at.most) }, visible: false, engine: PIECE_ENGINE, ...(o.project ? { project: o.project } : {}), ...(o.cookies ? { thirdPartyCookies: o.cookies } : {}) }); }
    catch { if (!over && mine === making) tell({ is: "failed" }); return; }
    if (over || mine !== making) { quiet(ops.close(made.id)); return; }
    id = made.id; width = at.at.w; capped = false;
    later(AWAY_MS);
  }
  /** Back to its own page, as when it was opened. */
  function again() { shown = false; last = Number.POSITIVE_INFINITY; if (id) { quiet(ops.hide(id)); quiet(ops.navigate(id, o.piece.url)); } tell({ is: "opening" }); later(AWAY_MS); }

  function draw() {
    const p = o.place();
    if (!id || !p) return;
    if (p.at.w !== width) { width = p.at.w; if (zoom !== 1) { zoom = 1; quiet(ops.zoom(id, 1)); } }
    const own = Math.min(rest, p.most), b = grown({ ...p.at, h: own }, own + Math.max(0, want - rest), p.area), k = JSON.stringify(b);
    if (shown || now.is === "shown") tell({ is: "shown", height: b.h, rest: own });
    // Taller than its place: it scrolls there.
    const cap = want > b.h + 1;
    if (cap !== capped) { capped = cap; quiet(ops.eval(id, pieceCap(cap))); }
    if (k === drawn) return;
    const taller = drawn !== "" && b.h > (JSON.parse(drawn) as Box).h;
    drawn = k;
    quiet(ops.setBounds(id, b));
    // Only grown does it lie over another page, so that is when it has to be on top.
    if (taller && shown) quiet(ops.show(id, { front: true }));
  }

  async function look() {
    const asked = id;
    if (over) return;
    if (!asked) { if (now.is === "opening" && o.place()) void make(); else if (now.is === "opening") later(AWAY_MS); return; }
    const raw = await ops.eval(asked, PIECE_STATE).catch(() => undefined);
    if (over || asked !== id) return;
    // No answer yet: the page is loading. No piece in it: a new document.
    if (raw === undefined) { later(AWAY_MS); return; }
    const s = readPieceState(raw);
    if (!s) { quiet(ops.eval(asked, pieceScript(o.piece))); later(AWAY_MS); return; }
    if (s.go) {
      o.open(s.go);
      if (s.left) { again(); return; }
    }
    last = s.touched;
    if (s.state === "secret" || s.state === "missing") { if (shown) { shown = false; quiet(ops.hide(asked)); } tell({ is: s.state }); later(HIDDEN_MS); return; }
    if (s.state === "shown") {
      // Against the view's own width, not the place's: before it is first shown some engines lay it out as wide as a window, and a part
      // that fills that was drawn at its smallest for good.
      const p = o.place(), fit = p ? Math.max(SMALLEST, Math.floor(zoom * fitWidth(s.w, s.room || p.at.w / zoom) * 100) / 100) : zoom;
      if (p && fit < zoom) { zoom = fit; quiet(ops.zoom(asked, fit)); later(NEAR_MS); return; }
      want = Math.max(24, Math.round(s.h * zoom));
      // Its own height is what it takes while nobody is in it; what opens under a press comes on top of that.
      if (!shown || !s.near) rest = want;
      now = { is: "shown", height: want, rest };
      draw();
      if (!shown && seen) { shown = true; quiet(ops.show(asked, { front: true })); }
      if (Math.min(s.touched, s.still) > SLEEP_AFTER_MS && !s.busy && !s.near && Date.now() >= awake) { await sleep(); return; }
    }
    later(!seen ? HIDDEN_MS : s.near || s.state === "waiting" ? NEAR_MS : AWAY_MS);
  }

  async function sleep() {
    const gone = id;
    const c = await ops.capture(gone, { format: "jpeg", quality: 80 }).catch(() => null);
    if (over || gone !== id) return;
    const picture = c?.dataUrl ?? (c?.data ? `data:${c.mime ?? "image/jpeg"};base64,${c.data}` : c?.png ? `data:image/png;base64,${c.png}` : "");
    // With nothing to show in its place it stays open, and is looked at as before: only a look hears of a press in it.
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(picture)) { awake = Date.now() + SLEEP_AFTER_MS; later(AWAY_MS); return; }
    id = ""; shown = false; drawn = "";
    tell({ is: "asleep", picture, rest: Math.min(rest, o.place()?.most ?? rest) });
    quiet(ops.close(gone));
  }

  const off = ops.onEvent((e) => {
    if (over || !id || e.id !== id) return;
    const ask = e.requestId ?? "";
    switch (e.event) {
      case "newWindow": if (e.url) o.open(e.url); break;
      case "navigated":
      case "loaded": void arrived(e.url); break;
      case "loadError": case "closed": case "hibernated": { const gone = id; id = ""; shown = false; if (e.event !== "closed") quiet(ops.close(gone)); tell({ is: "failed" }); break; }
      // A piece has no bar to ask in: it answers no, and its page in a tab can ask.
      case "permission": quiet(ops.answerPermission(id, ask, false)); o.refused?.("permission"); break;
      case "authRequest": quiet(ops.answerAuth(id, ask, { cancel: true })); o.refused?.("sign-in"); break;
      case "dialog": quiet(ops.answerDialog(id, ask, e.kind === "alert" || e.kind === "beforeunload")); break;
      case "fileChooser": quiet(ops.answerFileChooser(id, ask, { cancel: true })); o.refused?.("file"); break;
      case "download": if (e.state === "started" && e.awaitsAnswer && e.downloadId) { quiet(ops.answerDownload(id, e.downloadId, false)); o.refused?.("download"); } break;
    }
  });
  async function arrived(url?: string) {
    const asked = id, here = await ops.eval(asked, PIECE_STATE).catch(() => undefined);
    if (over || asked !== id || here === undefined) return;
    const s = readPieceState(here);
    // The same document: the page only changed its address, and `look` says whether the person asked for that.
    if (s) { if (s.go) { o.open(s.go); if (s.left) again(); } return; }
    // Somewhere else because the person pressed something: that page is a tab, and the piece goes back to its own. A page that moves by
    // itself (a sign-in that ran out) opens nothing.
    if (url && shown && last < PRESSED_MS && url.split("#")[0] !== o.piece.url.split("#")[0]) { o.open(url); again(); return; }
    shown = false; capped = false; quiet(ops.hide(asked));
    quiet(ops.eval(asked, pieceScript(o.piece)));
    later(NEAR_MS);
  }

  void make();
  return {
    placed: draw,
    seen(on) {
      if (seen === on) return;
      seen = on;
      if (!id) return;
      if (!on) { shown = false; quiet(ops.hide(id)); } else later(0);
    },
    front() { if (id && shown) quiet(ops.show(id, { front: true })); },
    wake() { if (!over && (now.is === "asleep" || now.is === "failed" || now.is === "missing")) { const gone = id; id = ""; if (gone) quiet(ops.close(gone)); void make(); } },
    close() { if (over) return; over = true; clearTimeout(timer); off(); if (id) quiet(ops.close(id)); id = ""; },
    get pageId() { return id; },
  };
}
