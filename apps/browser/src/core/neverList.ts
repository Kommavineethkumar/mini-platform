// The address a page is filed under, and the sites Mini never keeps anything of. Apart from lookAgain.ts, whose lists of time words in
// every language cost more to load than a widget may use. Pure.

/** Query parameters that only say where a click came from: dropped so one page is one snapshot. */
const TRACKING = new Set([
  "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "twclid", "ttclid", "li_fat_id", "igshid",
  "mc_cid", "mc_eid", "_ga", "_gl", "_hsenc", "_hsmi", "mkt_tok", "oly_anon_id", "oly_enc_id", "vero_id", "ref_src", "ref_url", "s_cid",
]);
export const isTracking = (name: string) => { const n = name.toLowerCase(); return n.startsWith("utm_") || TRACKING.has(n); };

/**
 * The address a snapshot is filed under: http(s) only, no fragment, no tracking parameters, no user name or password.
 * Null for anything else (mini://, file:, data:, about:, a malformed address).
 */
export function normalisePageUrl(raw: string): string | null {
  const URLCtor = (globalThis as { URL?: typeof URL }).URL;
  if (!URLCtor || typeof raw !== "string") return null;
  let u: URL;
  try { u = new URLCtor(raw.trim()); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  u.username = "";
  u.password = "";
  const keep = [...u.searchParams].filter(([name]) => !isTracking(name));
  u.search = keep.length ? `?${new URLSearchParams(keep).toString()}` : "";
  return u.href;
}

/**
 * Sites whose pages are never kept, at any address: mail, sign-in services and password managers, banks, payments and money
 * apps, and health portals. A host matches an entry or any subdomain of it. Small on purpose: the address patterns in
 * looksSignedIn and NEVER_HOST_LABEL catch the rest of the common cases, and the person's own list ("Never keep this site") the others.
 */
export const NEVER_STORE_HOSTS: readonly string[] = [
  // mail
  "mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.yahoo.com", "mail.aol.com", "proton.me",
  "protonmail.com", "mail.zoho.com", "mail.zoho.eu", "fastmail.com", "tuta.com", "hey.com", "icloud.com", "gmx.net", "gmx.com", "web.de",
  // sign-in and passwords
  "accounts.google.com", "myaccount.google.com", "login.microsoftonline.com", "login.live.com", "account.microsoft.com", "appleid.apple.com",
  "account.apple.com", "okta.com", "auth0.com", "onelogin.com", "duosecurity.com", "1password.com", "lastpass.com", "bitwarden.com",
  "id.me", "login.gov",
  // banks, payments and money
  "paypal.com", "venmo.com", "cash.app", "wise.com", "revolut.com", "monzo.com", "n26.com", "starlingbank.com", "chase.com",
  "bankofamerica.com", "wellsfargo.com", "citi.com", "capitalone.com", "americanexpress.com", "discover.com", "usbank.com", "schwab.com",
  "fidelity.com", "vanguard.com", "robinhood.com", "coinbase.com", "klarna.com", "barclays.co.uk", "hsbc.com", "hsbc.co.uk",
  "lloydsbank.com", "natwest.com", "santander.co.uk", "ing.com", "commbank.com.au", "rbc.com", "td.com",
  // health
  "mychart.com", "zocdoc.com", "doctolib.fr", "doctolib.de", "nhsapp.service.nhs.uk", "followmyhealth.com", "myhealthrecord.gov.au",
  "kp.org", "onemedical.com", "teladoc.com", "23andme.com",
];

/** Host labels that name a bank, a patient portal or a mail service: netbank.example, mychart.example.org, webmail.example.net. */
const NEVER_HOST_LABEL = /(^|[.-])((online|net|e|web|mobile|my|secure|private)?bank(ing)?|mychart|patient-?portal|myhealth|health-?portal|e?mail|webmail)([.-]|$)/i;

/** The host an address is filed under for the never-store list: lower case, without a leading "www.". Null for non-http(s). */
export function siteOf(url: string): string | null {
  const u = normalisePageUrl(url);
  if (!u) return null;
  return new URL(u).hostname.toLowerCase().replace(/^www\./, "") || null;
}

export const hostMatches = (host: string, entry: string) => host === entry || host.endsWith(`.${entry}`);

/** Whether an address is on the built-in never-store list or the person's own (`own`: hosts from "Never keep this site"). */
export function onNeverList(url: string, own: readonly string[] = []): boolean {
  const host = siteOf(url);
  if (!host) return true;
  const bare = host.replace(/^\[|\]$/g, "");
  return bare.endsWith(".bank") || NEVER_HOST_LABEL.test(bare.split(".").slice(0, -1).join(".")) || NEVER_STORE_HOSTS.some((e) => hostMatches(host, e)) || own.some((e) => hostMatches(host, e));
}

/** storage.kv key of the person's own never-store list. Outside LOOK_KV.prefix on purpose: Forget clears what Mini saw, not this. */
export const NEVER_KV_KEY = "browser.lookAgainNever";
export interface NeverList { v: 1; hosts: string[] }
/** Most hosts on the person's own list. */
export const MAX_NEVER_HOSTS = 500;

/** The hosts of a stored never-store list (anything malformed is dropped). */
export function readNeverList(raw: unknown): string[] {
  const list = raw && typeof raw === "object" && Array.isArray((raw as NeverList).hosts) ? (raw as NeverList).hosts : [];
  const out: string[] = [];
  for (const h of list) if (typeof h === "string" && /^[a-z0-9.\-[\]:]+$/i.test(h) && !out.includes(h.toLowerCase())) out.push(h.toLowerCase());
  return out.slice(0, MAX_NEVER_HOSTS);
}
