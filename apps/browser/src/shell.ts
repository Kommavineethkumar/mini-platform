// What the Browser asks of the shell. Occlusion goes through the SDK (`mini.ui.occlude`, `mini.ui.overlayRects`);
// `postShell` is only for the Browser band's own messages (`toolbar.*`, `layoutEdit.*`), which the SDK has no wrapper for.
import { setOverlayHold, setOverlayReady } from "@mini/kit";
import { mini, standalone } from "./mini";
import { trackOverlays, type OverlayMeasure } from "./overlayRects";

const post = (msg: Record<string, unknown>) => {
  if (standalone || typeof window === "undefined" || window.parent === window) return;
  try { window.parent.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ }
};

/** A message to the shell (the band's toolbar state and address-field requests). A no-op outside the shell. */
export const postShell = post;

// ---------------------------------------------------------------- occlusion (CONTRACT § 5, "Pop-ups over native pages")
//
// Two ways to show a pop-up of the Browser's own over its native page, the shell deciding which it can give:
//
// - Live (`mini.ui.liveOverlays()`: the desktop can lift the shell over live pages): the page is not touched. The Browser
//   tells the shell where its open menu is (`overlayRects`, from `overlayRects.ts`), then asks for `occlude`; the shell
//   keeps the page painting, draws this view above it where the menu is, and every press outside the menu reaches this
//   document, where the kit closes the menu. Only for menus with a backdrop (the shell counts the hold as a click shield
//   only then). If no usable box shows up within `OCCLUDE_READY_MS`, or a pop-up that cannot be live joins, it is Pictures.
// - Pictures (everything else, and what this always was): the shell answers `occlude` by painting pictures of the native
//   pages *above* the app panes, which would put a picture of the Browser's own page on top of the Browser's own menu. So
//   the Browser first takes its own page out of the way (pages.ts installs that step with `setLocalOcclusion`: a still in
//   its page area, the view hidden), and only then tells the shell, for whatever other native pages the pop-up may cover.
//
// Kit overlays (Popover, Dialog, Sheet) hold it too and stay invisible until it is settled (`setOverlayHold` /
// `setOverlayReady`), so a menu never flashes behind the page.

interface Holder { reason: string; live: boolean }
const holders = new Map<symbol, Holder>();
type Mode = "off" | "live" | "pictures";
let mode: Mode = "off";
/** True once the shell was told the boxes and `occlude on` for a live pop-up; the boxes are taken back when it ends. */
let liveSent = false;
/** The Browser's own step for its native page: true when the first pop-up opens, false when the last one closes. */
type LocalOcclusion = (on: boolean) => Promise<void> | void;
let local: LocalOcclusion | null = null;
let ready: Promise<void> | null = null;
let stopTracking: (() => void) | null = null;
/** Lets a kit overlay that waits for a live pop-up's decision go on; called once that is decided one way or the other. */
let settleLive: (() => void) | null = null;
/** Counts each start, so what an earlier one left running cannot act on a later one. */
let run = 0;
/** At the latest this long after a pop-up opens it is shown, even when the page could not be put away in time. */
export const OCCLUDE_READY_MS = 450;
/**
 * At the latest this long after a pop-up opens the shell is told, even when the Browser's own page is still up. It is much
 * longer than `OCCLUDE_READY_MS` on purpose: told too early, the shell takes a picture of the Browser's own page and paints it
 * above the Browser's own pop-up, where it stays until the pop-up closes (a slow computer: Add bookmark opened out of sight).
 */
export const OCCLUDE_TELL_MS = 4000;
/** The reasons the kit holds with for a menu or dialog that has a backdrop (state: ui/kit `Popover`, `Dialog`). */
const LIVE_REASONS: ReadonlySet<string> = new Set(["menu-backdrop", "dialog-backdrop"]);

export function setLocalOcclusion(fn: LocalOcclusion | null) { local = fn; }

const canGoLive = () => { try { return mini.ui.liveOverlays() === true; } catch { return false; } };
/** `occlude` on or off. The SDK is not ready before the handshake, and a send can fail: neither matters. */
const tellOcclude = (on: boolean) => { if (standalone) return; try { mini.ui.occlude(on); } catch { /* the shell is gone */ } };
/** The boxes to the shell; null takes them back. The SDK is not ready before the handshake, and a send can fail: neither matters. */
const sendRects = (m: OverlayMeasure | null) => { try { mini.ui.overlayRects(m ? { rects: m.rects, modal: m.modal } : null); } catch { /* best effort */ } };
/** The shell can take live overlays back after the handshake (a window that cannot lift a page): a live pop-up is then
 *  re-shown the Pictures way, so the shell's pictures never cover a menu above a page that is still up. Subscribed on first use. */
let watchingLive = false;
const watchLive = () => {
  if (watchingLive) return;
  try {
    mini.ui.onLiveOverlays((on) => { if (!on && mode === "live") void startPictures(); });
    watchingLive = true;
  } catch { /* the SDK is not ready or is older: the answer from the handshake stands */ }
};
const everyLive = () => [...holders.values()].every((h) => h.live);
/** Two frames: the time the desktop needs to lift the shell above the page once it was asked to. */
const afterLift = () => new Promise<void>((r) => {
  const cap = setTimeout(r, 120);
  if (typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(cap); r(); }));
});

function syncOcclusion() {
  if (holders.size === 0) { if (mode !== "off") closed(); return end(); }
  if (mode === "off") opened();
  if (mode === "off") return void (everyLive() && canGoLive() ? startLive() : startPictures());
  if (mode === "live" && !everyLive()) startPictures(); // a pop-up that needs pictures joined
}

function end() {
  if (mode === "off") return;
  const was = mode, sent = liveSent;
  mode = "off"; liveSent = false; ready = null; run++;
  stopTracking?.(); stopTracking = null;
  settleLive?.(); settleLive = null;
  if (was === "live" && !sent) return; // nothing was told to the shell
  tellOcclude(false);
  if (sent) sendRects(null);
  if (was === "pictures") try { void Promise.resolve(local?.(false)).catch(() => {}); } catch { /* best effort */ }
}

// ---------------------------------------------------------------- the keyboard goes back to the page
//
// A menu or dialog that was opened with the pointer, or from the page itself, gives the keyboard back to the page when it closes.
// One opened by a key on a control gives it back to that control (the kit does), or to the band's button in the shell.

/** Presses in this document so far: a dialog that opens with no press since a menu closed belongs to that menu. */
let presses = 0;
type By = "key" | "band" | null;
/** What the last press was: a key here, a key on one of the band's buttons, or anything else (the pointer, a key in the page). */
let by: By = null;
let openedBy: By = null;
let closedAt = -1;
let toPage: (() => void) | null = null;
/** Long enough for a menu's row to open its dialog, and for the page to be back on screen. */
export const PAGE_BACK_MS = 150;
export function setPageBack(fn: (() => void) | null) { toPage = fn; }
/** One of the band's buttons was pressed: by a key, or not. */
export function bandPressed(key: boolean) { presses++; by = key ? "band" : null; }
/** Whether the last press in this document was a key, whatever had the keyboard since. */
let keyed = false;
/** The control the person last used by key here is still the one with focus: asked when something over this view that a key opened closes. */
export const keyOnControl = () => keyed && !!document.activeElement && document.activeElement !== document.body;

function opened() {
  if (presses !== closedAt) openedBy = by;
  closedAt = -1;
}
function closed() {
  const from = openedBy;
  closedAt = presses;
  // After the press that closed it: that one may reach the menu before it is counted here.
  setTimeout(() => {
    if (closedAt < 0) return; // something else opened
    const at = closedAt = presses;
    if (from === "key") return;
    setTimeout(() => {
      if (closedAt !== at || presses !== at) return; // the person went on, or something else opened
      if (from === "band") post({ type: "toolbar.page", op: "button" }); else toPage?.();
    }, PAGE_BACK_MS);
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("keydown", () => { presses++; by = "key"; keyed = true; }, true);
  window.addEventListener("pointerdown", () => { presses++; by = null; keyed = false; }, true);
  // The keyboard went to the page or to the shell: what opens next was not opened by a key here.
  window.addEventListener("blur", () => { by = null; });
}

/** Pictures: the page is put away first, then the shell is told. Returns when that is done. */
function startPictures(): Promise<void> {
  const id = ++run;
  stopTracking?.(); stopTracking = null;
  const settled = settleLive; settleLive = null;
  mode = "pictures";
  const taken = liveSent;
  const finish = () => { liveSent = false; if (taken) sendRects(null); };
  if (!local) { tellOcclude(true); finish(); ready = null; settled?.(); return Promise.resolve(); }
  let step: Promise<void>;
  try { step = Promise.resolve(local(true)).catch(() => {}); } catch { step = Promise.resolve(); }
  const done = Promise.race([step, new Promise<void>((r) => setTimeout(r, OCCLUDE_READY_MS))]);
  ready = done;
  // The shell waits for the page itself, not for the pop-up's shorter limit (`OCCLUDE_TELL_MS`).
  void Promise.race([step, new Promise<void>((r) => setTimeout(r, OCCLUDE_TELL_MS))]).then(() => { if (id === run && mode === "pictures") { tellOcclude(true); finish(); } });
  void done.then(() => settled?.());
  return done;
}

/** Live: wait for the menu's first usable box, tell the shell where it is, then ask for `occlude`; keep the boxes current. */
function startLive() {
  const id = ++run;
  mode = "live";
  watchLive();
  let settle!: () => void;
  const decided = new Promise<void>((r) => { settle = r; });
  settleLive = settle;
  ready = decided.then(afterLift);
  const giveUp = setTimeout(() => {
    if (id !== run || liveSent) return;
    void startPictures();
  }, OCCLUDE_READY_MS);
  stopTracking = trackOverlays((m) => {
    // The first box with a backdrop is what makes it live; until then (the menu is still being laid out) wait for it.
    // After that a measure with no box or no backdrop (one menu swapping for another) is not sent: an empty report would make
    // the shell's hold a plain one, pictures for that moment. The boxes are taken back when the hold ends (`end`, `startPictures`).
    if (id !== run || mode !== "live" || !(m.rects.length > 0 && m.modal)) return;
    sendRects(m);
    if (liveSent) return;
    liveSent = true;
    clearTimeout(giveUp);
    tellOcclude(true);
    settleLive = null;
    settle();
  });
}

/** Hold the native pages out of the way while something of the Browser's own UI drops over them. Returns the release function. */
export function occlude(reason: string, opts: { live?: boolean } = {}): () => void {
  const key = Symbol(reason);
  holders.set(key, { reason, live: opts.live === true || LIVE_REASONS.has(reason) });
  syncOcclusion();
  let done = false;
  return () => { if (done) return; done = true; holders.delete(key); syncOcclusion(); };
}
export const occlusionHolders = () => [...holders.values()].map((h) => h.reason);
/** Resolves once the page is out of the way for the pop-ups open now; null when there is nothing to wait for. */
export const occlusionReady = (): Promise<void> | null => (holders.size > 0 ? ready : null);

// Every kit overlay drawn in this view holds occlusion and waits for it (the shell does the same for its own overlays).
setOverlayHold(occlude);
setOverlayReady(occlusionReady);

if (typeof window !== "undefined") window.addEventListener("pagehide", () => { holders.clear(); syncOcclusion(); });

// ---------------------------------------------------------------- shell.sidebar (CONTRACT § 3.4)

export const sidebarCap = <T = any>(op: "set" | "upsert" | "remove" | "list", args: Record<string, unknown> = {}) => mini.cap<T>("shell.sidebar", op, args);
