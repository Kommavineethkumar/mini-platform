import type { Mini } from "@mini/sdk";
import type { MiniEvent } from "@mini/types";

type EventSource = Pick<Mini, "on" | "eventsConnected">;

export function createPortalRefresh(refresh: () => void, account: string | undefined, org: string | undefined, scopes: string[], delay = 150) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; refresh(); }, delay);
  };
  const matches = (event: MiniEvent) => event.account === account && (!org || event.orgId === org);
  const invalidate = (event: MiniEvent) => {
    if (!matches(event) || !Array.isArray(event.scopes) || !event.scopes.some((scope) => scopes.includes(String(scope)))) return;
    schedule();
  };
  const resync = (event: MiniEvent) => { if (matches(event)) schedule(); };
  const refreshNow = () => { clearTimeout(timer); timer = undefined; refresh(); };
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
      offInvalidate(); offResync(); offVisibility();
      window.clearInterval(fallback);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(timer);
    };
  };
  return { invalidate, resync, refreshNow, subscribe };
}
