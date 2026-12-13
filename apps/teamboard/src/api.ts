// The view's connection to the portal: the host's proxy (`/api/v1/portal/{account}/…`, capability `portal.api`).
import { mini } from "@mini/sdk";
import { scopeBase, type BoardData, type Ctx } from "./core";
import { boardApi } from "./portal";
import type { PortalClient } from "./portal";

export function viewClient(account: string): PortalClient {
  return {
    request<T>(method: Parameters<PortalClient["request"]>[0], path: string, body?: unknown): Promise<T> {
      const route = path.replace(/^\/+/, "");
      // This list is reused for scoped reply context; don't join a Relay GET from another mounted view.
      if (method === "GET" && body === undefined && /^tasks\/[^/?#]+\/comments$/.test(route)) {
        return mini.request<T>("GET", `/api/v1/portal/${encodeURIComponent(account)}/${route}`, undefined, { cache: "no-store" });
      }
      return mini.portal.request<T>(account, method, route, body);
    },
  };
}

export const apiFor = (ctx: Ctx) => boardApi(viewClient(ctx.account ?? ""), ctx);

/** Use the ordinary Board GET once, without borrowing another view's read for an open blocker inspection. */
export function readBoardForInspection(ctx: Ctx) {
  const scope = scopeBase(ctx);
  if (!ctx.account || !scope) throw new Error("A shared Board is required.");
  return mini.request<BoardData>("GET", `/api/v1/portal/${encodeURIComponent(ctx.account)}${scope}/board`, undefined, { cache: "no-store" });
}

/** The signed-in person on the portal (id and name), for "Me" and "(you)". */
export const whoAmI = (account: string) =>
  viewClient(account).request<{ user: { id: string; name: string; email: string } }>("GET", "/me").then((r) => r.user);
