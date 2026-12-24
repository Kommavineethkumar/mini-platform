// The address of a page as it may leave the tab it is open in: into a project, to the team, or to another workspace. One rule for the
// shell and the Browser (docs/design/projects.md, "Privacy"; docs/design/pages-across-workspaces.md). Pure.

/** Parts of a query that carry a sign-in or a one-time right, by name. */
const SECRET = /(?:^|[_.-])(?:access|auth|authorization|code|credentials?|id_token|jwt|key|nonce|otp|pass|passwd|password|pwd|saml\w*|secret|session|sessionid|sid|sig|signature|state|ticket|token)$/i;
const CAMEL_SECRET = /(?:Token|Secret|Password|Signature|Session|SessionId|Key)$/;
/** Is this part of a query, by its name, a sign-in or a one-time right? */
export const isSecret = (name: string) => SECRET.test(name) || CAMEL_SECRET.test(name);
/** A fragment that is a plain place on the page. */
const PLAIN_PLACE = /^#[\w./!-]{1,200}$/;
export const PAGE_URL_MAX = 2048;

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
    for (const k of [...x.searchParams.keys()]) if (isSecret(k)) x.searchParams.delete(k);
    if (!PLAIN_PLACE.test(x.hash)) x.hash = "";
    return x.href.length <= PAGE_URL_MAX ? x.href : undefined;
  } catch { return undefined; }
}

const plain = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };
/**
 * Whether an address is one `pageUrl` could have given: for the side that receives it, which checks and never cleans, so that a
 * caller that forgot to clean is refused. Works without a URL parser, for app workers.
 */
export function isCleanPageUrl(u: unknown): u is string {
  if (typeof u !== "string" || u.length > PAGE_URL_MAX) return false;
  const m = /^https?:\/\/([^/?#\\\s@]+)(\/[^?#\s]*)?(?:\?([^#\s]*))?(#\S*)?$/i.exec(u);
  if (!m || (m[4] !== undefined && !PLAIN_PLACE.test(m[4]))) return false;
  return !(m[3] ?? "").split("&").some((part) => part !== "" && isSecret(plain(part.split("=", 1)[0] ?? "")));
}
