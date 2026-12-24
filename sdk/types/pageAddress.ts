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

/** Words in an address that say the odd-looking part after them lets someone in: `/reset/…`, `/magic-link/…`. An "author" is not one. */
const DOOR = /reset|magic|invit|verif|confirm|token|log-?in|sign-?in|auth(?!or)|activat|password/i;
/** One part of an address that no person wrote: long, with letters and digits mixed, and not words with a number between them. */
const oddPart = (p: string): boolean => p.length >= 16 && /^[\w.~=-]+$/.test(p) && p.split(/[-_.~=]+/).some((x) => x.length >= 6 && /\d/.test(x) && /[a-z]/i.test(x));
/** A signed token, wherever it stands. */
const JWT = /\beyJ[\w-]{8,}\.[\w-]{8,}/;

/**
 * Whether a link may let whoever has it in: a user name or password, a query or fragment value named like a sign-in, a one-time
 * part in the path (`/magic-link/9f3a…`), or a signed token. Such a link can be opened once and is never kept: taking the part
 * out, as `pageUrl` does, would keep a link that no longer works. Works without a URL parser, for app workers.
 */
export function carriesSignIn(u: string): boolean {
  const m = /^https?:[\\/]+([^/?#\\]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/is.exec(u.trim());
  if (!m) return false;
  if ((m[1] ?? "").includes("@") || JWT.test(u)) return true;
  const named = (part: string) => part.split(/[?&;]/).some((x) => x.includes("=") && isSecret(plain(x.split("=", 1)[0] ?? "")));
  if (named(m[3] ?? "") || named(m[4] ?? "")) return true;
  const path = plain(m[2] ?? ""), at = path.search(DOOR);
  return at >= 0 && path.slice(at).split("/").some(oddPart);
}
