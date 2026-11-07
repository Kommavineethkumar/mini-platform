// The view's connection to the portal: the host's proxy (`/api/v1/portal/{account}/…`, capability `portal.api`).
import { mini } from "@mini/sdk";
import type { Ctx } from "./core";
import { boardApi } from "./portal";
import type { PortalClient } from "./portal";

export function viewClient(account: string): PortalClient {
  return { request: (method, path, body) => mini.portal.request(account, method, path.replace(/^\/+/, ""), body) as Promise<any> };
}

export const apiFor = (ctx: Ctx) => boardApi(viewClient(ctx.account ?? ""), ctx);

/** The signed-in person on the portal (id and name), for "Me" and "(you)". */
export const whoAmI = (account: string) =>
  viewClient(account).request<{ user: { id: string; name: string; email: string } }>("GET", "/me").then((r) => r.user);
