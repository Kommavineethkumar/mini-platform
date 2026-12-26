// Apart from lookAgain.ts, whose words for times in every language cost more to load than what reads a page for another app may use.
/** Whole path segments that mark an account area (`/login`, `/login.php`, `/settings/...`): a page there is not kept, since its text is likely about the person. */
const ACCOUNT_PATH = /(^|\/)(login|log-in|signin|sign-in|signup|sign-up|logout|auth|oauth2?|sso|saml|account|accounts|my-account|profile|settings|preferences|billing|checkout|cart|basket|wallet|payment|payments|orders|statements?|transactions|banking|inbox|messages|webmail|mychart|patient-portal|medical-records?|health-records?|admin|dashboard|2fa|mfa|password|reset-password)(\.[a-z0-9]+)?(\/|$)/i;
const ACCOUNT_HOST = /^(login|signin|auth|accounts?|sso|id|secure|mail|webmail|inbox|my|admin|dashboard|portal|billing|pay|checkout)\./i;
const PASSWORD_FIELD = /<input\b[^>]*\btype\s*=\s*["']?password\b/i;

/**
 * A cheap guess that the page is a sign-in or sits behind one: a password field in the page, or an address that names an account
 * area (accounts.example.com, /login, /settings, /checkout). Pages behind a sign-in at an ordinary address (a members-only article,
 * a doc in a web app) cannot be told apart cheaply and are kept; Forget clears them with the rest.
 */
export function looksSignedIn(url: string, html = ""): boolean {
  if (PASSWORD_FIELD.test(html)) return true;
  let u: URL;
  try { u = new URL(url); } catch { return true; }
  return ACCOUNT_HOST.test(u.hostname) || ACCOUNT_PATH.test(u.pathname);
}
