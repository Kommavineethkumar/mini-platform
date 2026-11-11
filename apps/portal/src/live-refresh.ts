import type { Mini } from "@mini/sdk";
import type { MiniEvent } from "@mini/types";

type EventSource = Pick<Mini, "on" | "eventsConnected">;

export function createPortalRefresh(refresh: (event?: MiniEvent) => void, account: string, org: string, delay = 150) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: MiniEvent | undefined;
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
  const refreshNow = () => { clearTimeout(timer); timer = undefined; pending = undefined; refresh(); };
  const subscribe = (mini: EventSource) => {
    const offInvalidate = mini.on("portal.invalidate", invalidate);
    const offResync = mini.on("portal.resync", resync);
    const offVisibility = mini.on("visibility", (visible) => { if (visible) refreshNow(); });
    const fallback = window.setInterval(() => {
      if (!mini.eventsConnected && document.visibilityState === "visible") refreshNow();
    }, 60_000);
    const onFocus = () => refreshNow();
    const onVisibility = () => { if (document.visibilityState === "visible") refreshNow(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      offInvalidate(); offResync(); offVisibility(); window.clearInterval(fallback);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(timer);
    };
  };
  return { invalidate, resync, refreshNow, subscribe };
}
