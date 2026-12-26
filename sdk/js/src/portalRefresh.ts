// Shared portal live-refresh scheduler: debounced invalidation/resync, focus/visibility resume with cooldown,
// and a 60 s fallback poll that runs only while the frame is visible and disconnected from live events.
import type { MiniEvent } from "@mini/types";

export interface PortalRefreshSource {
  on(event: "portal.invalidate" | "portal.resync", fn: (e: MiniEvent) => void): () => void;
  on(event: "visibility", fn: (visible: boolean) => void): () => void;
  readonly eventsConnected: boolean;
}

const FOCUS_COOLDOWN_MS = 250;

export interface PortalRefreshOptions<E = MiniEvent | undefined> {
  delay?: number;
  matches: (event: MiniEvent) => boolean;
  acceptInvalidate?: (event: MiniEvent) => boolean;
  mergePending?: (pending: E | undefined, event: MiniEvent) => E;
  onRefresh: (value?: E) => void;
}

export function createPortalRefreshBase<E = MiniEvent | undefined>(opts: PortalRefreshOptions<E>) {
  const delay = opts.delay ?? 150;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: E | undefined;
  let lastResumeAt = 0;

  const schedule = (event: MiniEvent) => {
    if (opts.mergePending) pending = opts.mergePending(pending, event);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const value = pending;
      timer = undefined;
      pending = undefined;
      opts.onRefresh(value);
    }, delay);
  };

  const invalidate = (event: MiniEvent) => {
    if (!opts.matches(event) || (opts.acceptInvalidate && !opts.acceptInvalidate(event))) return;
    schedule(event);
  };
  const resync = (event: MiniEvent) => {
    if (opts.matches(event)) schedule(event);
  };
  const refreshNow = () => {
    clearTimeout(timer);
    timer = undefined;
    pending = undefined;
    lastResumeAt = Date.now();
    opts.onRefresh();
  };
  const onResume = () => {
    const now = Date.now();
    if (now - lastResumeAt < FOCUS_COOLDOWN_MS) return;
    refreshNow();
  };

  const subscribe = (mini: PortalRefreshSource) => {
    const offInvalidate = mini.on("portal.invalidate", invalidate);
    const offResync = mini.on("portal.resync", resync);
    // The 60 s fallback runs only while the shell shows this frame and the document is visible; a parked frame keeps no timer.
    let shellShown = true;
    let fallback: number | undefined;
    const stopFallback = () => {
      if (fallback !== undefined) {
        window.clearInterval(fallback);
        fallback = undefined;
      }
    };
    const syncFallback = () => {
      if (!(shellShown && document.visibilityState === "visible")) {
        stopFallback();
        return;
      }
      if (fallback === undefined) {
        fallback = window.setInterval(() => {
          if (!mini.eventsConnected) refreshNow();
        }, 60_000);
      }
    };
    const offVisibility = mini.on("visibility", (visible) => {
      shellShown = !!visible;
      syncFallback();
      if (visible) onResume();
    });
    syncFallback();
    const onFocus = () => onResume();
    const onVisibility = () => {
      syncFallback();
      if (document.visibilityState === "visible") onResume();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      offInvalidate();
      offResync();
      offVisibility();
      stopFallback();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(timer);
    };
  };

  return { invalidate, resync, refreshNow, subscribe };
}
