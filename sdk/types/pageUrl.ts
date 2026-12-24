// The address Mini keeps for a page after its tab is gone: a project's pointer (ui/shell/src/state/projects.ts) and what the Browser keeps
// of a project's closed page (apps/browser/src/core/projectTabs.ts) both go through it, so neither holds a sign-in. Pure.

/** Parts of a query that carry a sign-in or a one-time right, by name. */
const SECRET = /(?:^|[_.-])(?:access|auth|authorization|code|credentials?|id_token|jwt|key|nonce|otp|pass|passwd|password|pwd|saml\w*|secret|session|sessionid|sid|sig|signature|state|ticket|token)$/i;
const CAMEL_SECRET = /(?:Token|Secret|Password|Signature|Session|SessionId|Key)$/;
/**
 * The address kept for a page: http and https only, no user name or password, no query part that looks like a sign-in, and a
 * fragment only when it is a plain place on the page (never `#access_token=…`). The rest of the query stays, because for many
 * sites it is the page.
 */
export function pageUrl(u: string | undefined): string | undefined {
  if (!u) return undefined;
  try {
    const x = new URL(u);
    if (x.protocol !== "http:" && x.protocol !== "https:") return undefined;
    x.username = ""; x.password = "";
    for (const k of [...x.searchParams.keys()]) if (SECRET.test(k) || CAMEL_SECRET.test(k)) x.searchParams.delete(k);
    if (!/^#[\w./!-]{1,200}$/.test(x.hash)) x.hash = "";
    return x.href.length <= 2048 ? x.href : undefined;
  } catch { return undefined; }
}
