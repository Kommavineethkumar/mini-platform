import type { OverlayRect } from "@mini/types";
import { OVERLAY_COORD_MAX, OVERLAY_RADIUS_MAX, OVERLAY_RECTS_MAX } from "@mini/types";
import type { Bridge } from "./bridge";

/** What `overlayRects` takes: the boxes of the open menu or pop-up, in this app's viewport CSS pixels. */
export interface OverlayReport { rects: OverlayRect[]; modal?: boolean }

/** Pop-up room over native pages (CONTRACT § 5, "Pop-ups over native pages"). */
export interface OccludeUi {
  /**
   * Native pages (`mini.webview`, desktop only) are drawn above every HTML layer, including this app's own
   * menus and popovers. Call `occlude(true)` while a menu, popover or suggestion list of yours may cover
   * one of your pages, and `occlude(false)` when it closes: the shell swaps the pages for pictures in
   * between. Harmless outside the desktop window.
   */
  occlude(on: boolean): void;
  /**
   * Whether this shell can keep a page live under your menu: when true, report the menu's boxes with `overlayRects`
   * before `occlude(true)` and skip hiding your own page. False (or before the handshake): nothing changes, the pages
   * are swapped for pictures as `occlude` says. The shell can take it back later (a window that cannot lift a page): see
   * `onLiveOverlays`.
   */
  liveOverlays(): boolean;
  /**
   * `cb(live)` when `liveOverlays()` changes after the handshake (the shell says `overlay.live`). When it turns false
   * while your menu is open, put your own page away and use `occlude(true)` as before. Returns the stop function.
   */
  onLiveOverlays(cb: (live: boolean) => void): () => void;
  /**
   * Where your open menu or pop-up is, in this frame's CSS pixels (`rects`, at most 16; `r` is a corner radius), and
   * `modal`: a press outside the menu is yours to handle, so close it. Send it before `occlude(true)`, again whenever
   * the boxes move or grow, and `null` (or no rectangles) when the menu closes. The shell clamps every box to this
   * frame; a malformed report is ignored whole. Nothing outside your own frame can be shielded or uncovered.
   */
  overlayRects(report: OverlayReport | null): void;
  /**
   * Where the person types and the buttons beside it (a message box with its Send), in this frame's CSS pixels: at most 4
   * boxes. Mini's own notices, requests for approval included, then show above them instead of on top. Send it again when
   * the boxes move or grow, and `null` when they are gone. It only asks: every notice is still shown.
   */
  keepClear(rects: readonly { x: number; y: number; w: number; h: number }[] | null): void;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** The boxes `overlayRects` would send: bounded, finite, drawn from the report only; null when nothing usable is left. */
export function cleanOverlayRects(rects: readonly OverlayRect[]): OverlayRect[] {
  const out: OverlayRect[] = [];
  for (const r of rects.slice(0, OVERLAY_RECTS_MAX)) {
    if (!r || !finite(r.x) || !finite(r.y) || !finite(r.w) || !finite(r.h)) continue;
    if (r.w <= 0 || r.h <= 0 || Math.abs(r.x) > OVERLAY_COORD_MAX || Math.abs(r.y) > OVERLAY_COORD_MAX || r.w > OVERLAY_COORD_MAX || r.h > OVERLAY_COORD_MAX) continue;
    const box: OverlayRect = { x: r.x, y: r.y, w: r.w, h: r.h };
    if (finite(r.r) && r.r >= 0) box.r = Math.min(r.r, OVERLAY_RADIUS_MAX);
    out.push(box);
  }
  return out;
}

export function makeOcclude(bridge: Bridge): OccludeUi {
  const live = () => bridge.initMessage?.liveOverlays === true;
  const watchers = new Set<(live: boolean) => void>();
  // The bridge has already folded the message into `initMessage` (it listens from the handshake on, so a flip is never
  // missed before the first use of `mini.ui`); this only tells the watchers.
  bridge.on("overlay.live", (m) => {
    if (typeof m.on !== "boolean") return; // a malformed message changes nothing
    for (const cb of [...watchers]) { try { cb(live()); } catch { /* a watcher's error is its own */ } }
  });
  return {
    occlude: (on) => bridge.post("occlude", { on: !!on }),
    liveOverlays: live,
    onLiveOverlays: (cb) => { watchers.add(cb); return () => { watchers.delete(cb); }; },
    overlayRects: (report) => {
      const rects = report ? cleanOverlayRects(report.rects ?? []) : [];
      bridge.post("overlay.rects", rects.length > 0 && report?.modal ? { rects, modal: true } : { rects });
    },
    keepClear: (rects) => bridge.post("keepClear", { rects: cleanOverlayRects((rects ?? []).slice(0, 4)).map(({ x, y, w, h }) => ({ x, y, w, h })) }),
  };
}
