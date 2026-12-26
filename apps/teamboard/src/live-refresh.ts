import { createPortalRefreshBase } from "@mini/sdk/portal-refresh";

export function createPortalRefresh(refresh: () => void, account: string | undefined, org: string | undefined, scopes: string[], delay = 150) {
  return createPortalRefreshBase({
    delay,
    matches: (event) => event.account === account && (!org || event.orgId === org),
    acceptInvalidate: (event) => Array.isArray(event.scopes) && event.scopes.some((scope) => scopes.includes(String(scope))),
    onRefresh: () => refresh(),
  });
}
