import type { Mini } from "@mini/sdk";
import type { MiniEvent } from "@mini/types";

type EventSource = Pick<Mini, "on" | "eventsConnected">;

const FOCUS_COOLDOWN_MS = 250;

export function createPortalRefresh(refresh: (event?: MiniEvent) => void, account: string, org: string, delay = 150) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: MiniEvent | undefined;
  let lastResumeAt = 0;
  const schedule = (event: MiniEvent) => {
    const scopes = new Set<string>([
      ...(Array.isArray(pending?.scopes) ? pending.scopes.map(String) : []),
      ...(event.type === "portal.resync" ? ["tasks", "snapshots", "members", "catalog", "tree", "policy"] : Array.isArray(event.scopes) ? event.scopes.map(String) : []),
    ]);
    pending = { ...pending, ...event, type: pending?.type === "portal.resync" || event.type === "portal.resync" ? "portal.resync" : event.type, scopes: [...scopes] };
    clearTimeout(timer);
    timer = setTimeout(() => { const value = pending; timer = undefined; pending = undefined; refresh(value); }, delay);
  };
  const matches = (event: MiniEvent) => event.account === account && event.orgId === org;
  const invalidate = (event: MiniEvent) => { if (matches(event)) schedule(event); };
  const resync = (event: MiniEvent) => { if (matches(event)) schedule(event); };
  const refreshNow = () => { clearTimeout(timer); timer = undefined; pending = undefined; lastResumeAt = Date.now(); refresh(); };
  const onResume = () => {
    const now = Date.now();
    if (now - lastResumeAt < FOCUS_COOLDOWN_MS) return;
    refreshNow();
  };
  const subscribe = (mini: EventSource) => {
    const offInvalidate = mini.on("portal.invalidate", invalidate);
    const offResync = mini.on("portal.resync", resync);
    // The 60 s fallback runs only while the shell shows this frame and the document is visible; a parked frame keeps no timer.
    let shellShown = true;
    let fallback: number | undefined;
    const stopFallback = () => { if (fallback !== undefined) { window.clearInterval(fallback); fallback = undefined; } };
    const syncFallback = () => {
      if (!(shellShown && document.visibilityState === "visible")) { stopFallback(); return; }
      if (fallback === undefined) fallback = window.setInterval(() => { if (!mini.eventsConnected) refreshNow(); }, 60_000);
    };
    const offVisibility = mini.on("visibility", (visible) => { shellShown = !!visible; syncFallback(); if (visible) onResume(); });
    syncFallback();
    const onFocus = () => onResume();
    const onVisibility = () => { syncFallback(); if (document.visibilityState === "visible") onResume(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      offInvalidate(); offResync(); offVisibility(); stopFallback();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(timer);
    };
  };
  return { invalidate, resync, refreshNow, subscribe };
}
