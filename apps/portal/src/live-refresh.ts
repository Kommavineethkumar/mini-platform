import { createPortalRefreshBase } from "@mini/sdk/portal-refresh";
import type { MiniEvent } from "@mini/types";

const RESYNC_SCOPES = ["tasks", "snapshots", "members", "catalog", "tree", "policy"];

export function createPortalRefresh(refresh: (event?: MiniEvent) => void, account: string, org: string, delay = 150) {
  return createPortalRefreshBase<MiniEvent>({
    delay,
    matches: (event) => event.account === account && event.orgId === org,
    mergePending: (pending, event) => {
      const scopes = new Set<string>([
        ...(Array.isArray(pending?.scopes) ? pending.scopes.map(String) : []),
        ...(event.type === "portal.resync" ? RESYNC_SCOPES : Array.isArray(event.scopes) ? event.scopes.map(String) : []),
      ]);
      return {
        ...pending,
        ...event,
        type: pending?.type === "portal.resync" || event.type === "portal.resync" ? "portal.resync" : event.type,
        scopes: [...scopes],
      };
    },
    onRefresh: refresh,
  });
}
