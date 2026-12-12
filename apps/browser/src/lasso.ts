// Lasso for web pages: the shell draws a panel beside the text selected in a page, so the Browser tells the shell what is
// selected. Pages are native views, so the SDK's own selection listener cannot see them. The host offers no page-to-app
// channel (no injected script or message binding), only `eval`, so while the selection can matter the Browser reads it on a
// modest timer. A host binding that pushes `selectionchange` would replace the timer; nothing else here would change.

import type { SelectionReport } from "@mini/sdk";

export const LASSO_MAX = 4000;
export const LASSO_POLL_MS = 400;
/** Sanity bound on anything the page reports as a position or size (CSS pixels). */
const COORD_LIMIT = 1e6;

export interface PageRect { x: number; y: number; w: number; h: number }
export interface PageSelection { text: string; rect: PageRect | null; editable: boolean }

/**
 * Runs in the page and returns `{ text, rect, editable }` (rect in the top page's viewport, CSS pixels). It is one closure that
 * leaves no global behind and takes no input. It follows the focus into open shadow roots and same-origin iframes (adding the
 * frame offsets); a cross-origin iframe is not readable and reads as no selection. Password fields are never read. Text in a
 * closed shadow root is not reachable and reads as no selection.
 */
export const LASSO_SCRIPT = `(function () {
  var none = { text: "", rect: null, editable: false };
  try {
    var MAX = ${LASSO_MAX};
    var doc = document, win = window, ox = 0, oy = 0, ae = null;
    for (var depth = 0; depth < 5; depth++) {
      ae = doc.activeElement;
      while (ae && ae.shadowRoot && ae.shadowRoot.activeElement) ae = ae.shadowRoot.activeElement;
      var inner = null;
      if (ae && ae.tagName === "IFRAME") { try { inner = ae.contentDocument; } catch (e) { inner = null; } }
      if (!inner) break;
      var fr = ae.getBoundingClientRect();
      ox += fr.left + ae.clientLeft; oy += fr.top + ae.clientTop;
      win = ae.contentWindow; doc = inner; ae = null;
    }
    var tag = ae && ae.tagName, text = "", box = null, editable = false;
    if (tag === "INPUT" || tag === "TEXTAREA") {
      if (tag === "INPUT" && !/^(text|search|url|tel|email)?$/.test(String(ae.type || "").toLowerCase())) return none;
      var s = ae.selectionStart, e = ae.selectionEnd;
      if (typeof s !== "number" || typeof e !== "number" || s === e) return none;
      text = String(ae.value).slice(s, Math.min(e, s + MAX * 2));
      box = ae.getBoundingClientRect();
      editable = true;
    } else {
      var sel = win.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return none;
      text = sel.toString();
      box = sel.getRangeAt(0).getBoundingClientRect();
      editable = !!(ae && ae.isContentEditable);
    }
    text = text.trim().slice(0, MAX);
    if (!text) return none;
    var rect = box && (box.width > 0 || box.height > 0) ? { x: box.left + ox, y: box.top + oy, w: box.width, h: box.height } : null;
    return { text: text, rect: rect, editable: editable };
  } catch (err) { return none; }
})()`;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= COORD_LIMIT;

/** What the page answered, checked: anything wrong in it reads as "nothing selected" (a rect alone is dropped, not the text). */
export function parseSelection(raw: unknown): PageSelection | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.text !== "string") return null;
  const text = r.text.trim().slice(0, LASSO_MAX);
  if (!text) return null;
  const q = r.rect as Record<string, unknown> | null | undefined;
  const rect = q && typeof q === "object" && finite(q.x) && finite(q.y) && finite(q.w) && finite(q.h) && q.w >= 0 && q.h >= 0 && (q.w > 0 || q.h > 0)
    ? { x: q.x, y: q.y, w: q.w, h: q.h }
    : null;
  return { text, rect, editable: r.editable === true };
}

/** A page zoom factor that is safe to multiply by: 1 when it is missing or odd. */
export const safeZoom = (z: unknown): number => (typeof z === "number" && Number.isFinite(z) && z > 0 ? Math.min(Math.max(z, 0.1), 10) : 1);

/** Page-viewport rect to the app frame's viewport: the page sits at the container's corner and is scaled by the tab's zoom. */
export function toFrameRect(rect: PageRect, container: { left: number; top: number }, zoom?: number): PageRect {
  const z = safeZoom(zoom);
  return { x: container.left + rect.x * z, y: container.top + rect.y * z, w: rect.w * z, h: rect.h * z };
}

export interface LassoTab { id: string; url: string; title: string; private: boolean; agent: boolean; sleeping?: boolean; zoom?: number }
export interface LassoState {
  tab: LassoTab | null;
  /** The Browser's frame is on screen. */
  appVisible: boolean;
  /** The page itself is on screen: not covered by an internal page, reader or overlay, not loading, not failed, has a view. */
  pageShown: boolean;
}

/** `read` = ask the page; `off` = report cleared. A private tab is never read, so no text of it can leave. Agent tabs are not the person's selection. */
export function lassoMode(s: LassoState): "read" | "off" {
  const t = s.tab;
  if (!t || t.private || t.agent || t.sleeping || !s.appVisible || !s.pageShown) return "off";
  return /^https?:\/\//i.test(t.url) ? "read" : "off";
}

/** The report for a read result, or null when nothing is selected. */
export function buildReport(tab: LassoTab, sel: PageSelection | null, container: { left: number; top: number } | null): SelectionReport | null {
  if (!sel) return null;
  return {
    text: sel.text,
    ...(sel.rect && container ? { rect: toFrameRect(sel.rect, container, tab.zoom) } : {}),
    ...(sel.editable ? { editable: true } : {}),
    url: tab.url,
    ...(tab.title ? { title: tab.title } : {}),
  };
}

export interface LassoDeps {
  state(): LassoState;
  evalIn(tabId: string, script: string): Promise<unknown>;
  container(): { left: number; top: number } | null;
  report(sel: SelectionReport | null): void;
  /** Injectable for tests. */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
}

export interface Lasso {
  /** Re-evaluate whether the page can be read now; starts or stops the timer and clears the report when it stops. */
  sync(): void;
  tick(): Promise<void>;
  stop(): void;
}

export function createLasso(deps: LassoDeps): Lasso {
  const every = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const cancel = deps.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
  let timer: unknown = null;
  let last: string | null = null; // key of the last thing reported; null = cleared
  let busy = false;
  let epoch = 0; // bumped on every change of tab or url, so an answer from before it is dropped

  let seen = "";
  const emit = (sel: SelectionReport | null) => {
    const key = sel ? JSON.stringify(sel) : null;
    if (key === last) return;
    last = key;
    deps.report(sel);
  };
  const clear = () => {
    if (timer !== null) { cancel(timer); timer = null; }
    emit(null);
  };
  const track = (s: LassoState) => {
    const id = s.tab ? `${s.tab.id}\n${s.tab.url}` : "";
    if (id !== seen) { seen = id; epoch++; emit(null); }
  };

  const tick = async () => {
    if (busy) return;
    const s = deps.state();
    track(s);
    // Only `sync` (driven by the signals) stops the timer; a tick that finds the page covered just clears the report.
    if (lassoMode(s) !== "read" || !s.tab) { emit(null); return; }
    const tab = s.tab, at = epoch;
    busy = true;
    let raw: unknown = null;
    try { raw = await deps.evalIn(tab.id, LASSO_SCRIPT); } catch { raw = null; } finally { busy = false; }
    const now = deps.state();
    track(now);
    if (at !== epoch || lassoMode(now) !== "read" || now.tab?.id !== tab.id) return;
    emit(buildReport(now.tab, parseSelection(raw), deps.container()));
  };

  return {
    sync() {
      const s = deps.state();
      track(s);
      if (lassoMode(s) !== "read") { clear(); return; }
      if (timer === null) { timer = every(() => { void tick(); }, LASSO_POLL_MS); void tick(); }
    },
    tick,
    stop() { clear(); },
  };
}

/**
 * Where to cut a page picture for a dragged area. `rect` is in the app frame's viewport; the page fills `container`, and the picture
 * (`imgW` × `imgH` pixels) shows exactly that. Returns the crop in picture pixels, or null when the area misses the page or is empty.
 */
export function cropBox(rect: PageRect, container: { left: number; top: number; width: number; height: number }, imgW: number, imgH: number): PageRect | null {
  if (!(container.width > 0 && container.height > 0 && imgW > 0 && imgH > 0)) return null;
  const x0 = Math.max(rect.x, container.left), y0 = Math.max(rect.y, container.top);
  const x1 = Math.min(rect.x + rect.w, container.left + container.width), y1 = Math.min(rect.y + rect.h, container.top + container.height);
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  const sx = imgW / container.width, sy = imgH / container.height;
  return { x: Math.round((x0 - container.left) * sx), y: Math.round((y0 - container.top) * sy), w: Math.max(1, Math.round((x1 - x0) * sx)), h: Math.max(1, Math.round((y1 - y0) * sy)) };
}
