// Link safety: an offline look at an address before the engine is asked for it. Four signs that an address is a fake or a known
// bad one, all read from the address alone. Nothing is looked up, sent or logged. The Browser warns on a hit; it never blocks.
import { isLookalikeLabel, parseUrl } from "./url";

export type LinkWhy = "mixed_script" | "brand_in_host" | "ip_login" | "known_bad";

export type LinkVerdict = { ok: true } | { ok: false; why: LinkWhy; host: string };

/** Hosts known to be bad. Small on purpose, and every entry matches the host and its subdomains. The two `.test` names are the
 *  ones Google publishes for trying a warning, so the check can be seen working without visiting a real bad site. */
export const BUNDLED_BAD_HOSTS: ReadonlySet<string> = new Set(["malware.testing.google.test", "phishing.testing.google.test"]);

/** A brand and the addresses that really are its own. Only a host under none of them, but wearing the name, is a warning. */
export const BRAND_NAMES: Readonly<Record<string, readonly string[]>> = {
  paypal: ["paypal.com", "paypal.me"],
  apple: ["apple.com", "icloud.com"],
  microsoft: ["microsoft.com", "live.com", "office.com", "microsoftonline.com"],
  google: ["google.com", "gmail.com", "youtube.com"],
  amazon: ["amazon.com", "amazon.co.uk", "amazon.de", "amazon.in", "amazon.ca", "amazon.fr", "amazon.es", "amazon.it", "amazon.co.jp", "amazon.com.au"],
  facebook: ["facebook.com", "fb.com"],
  instagram: ["instagram.com"],
  netflix: ["netflix.com"],
  dropbox: ["dropbox.com"],
  linkedin: ["linkedin.com"],
  github: ["github.com"],
  whatsapp: ["whatsapp.com", "whatsapp.net"],
  coinbase: ["coinbase.com"],
  binance: ["binance.com"],
  metamask: ["metamask.io"],
  chase: ["chase.com"],
  wellsfargo: ["wellsfargo.com"],
  steam: ["steampowered.com", "steamcommunity.com"],
};

/** Words that make a name with a brand in it read as a sign-in or account page. */
const LURE_WORDS = new Set(["login", "signin", "secure", "verify", "verification", "account", "accounts", "support", "update", "billing", "wallet", "help", "auth", "recovery", "unlock", "service", "services", "id"]);
/** Words in a path or query that ask for a sign-in. */
const LOGIN_PATH_RE = /(?:^|[^a-z])(?:login|log-in|signin|sign-in|verify|password|account)(?:[^a-z]|$)/;

// Where the registrable domain starts. A short list of two-part endings and of hosting names that give each customer a label.
const TWO_PART_ENDINGS = new Set(["co.uk", "org.uk", "ac.uk", "com.au", "net.au", "co.nz", "co.jp", "co.in", "co.za", "com.br", "com.mx", "com.tr", "com.cn", "com.sg", "com.hk"]);
const SHARED_HOSTING = new Set(["github.io", "pages.dev", "netlify.app", "vercel.app", "web.app", "firebaseapp.com", "herokuapp.com", "blogspot.com", "wordpress.com", "azurewebsites.net", "workers.dev", "appspot.com", "glitch.me", "repl.co"]);

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

const isPrivateIp = (h: string): boolean => {
  if (h.startsWith("[")) return /^\[(?:::1|fe80:|f[cd][0-9a-f]{2}:)/i.test(h);
  const [a, b] = h.split(".").map(Number);
  return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
};

/** The labels in front of the registrable domain, and the domain's own first label. */
function split(host: string): { subs: string[]; label: string } | null {
  const parts = host.split(".");
  if (parts.length < 2) return null;
  const end = parts.slice(-2).join(".");
  const take = TWO_PART_ENDINGS.has(end) || SHARED_HOSTING.has(end) ? 3 : 2;
  if (parts.length < take) return null;
  return { subs: parts.slice(0, -take), label: parts[parts.length - take] };
}

const badHost = (host: string): boolean => {
  for (let h = host; h; h = h.includes(".") ? h.slice(h.indexOf(".") + 1) : "") if (BUNDLED_BAD_HOSTS.has(h)) return true;
  return false;
};

function brandIn(host: string): boolean {
  const s = split(host);
  if (!s) return false;
  for (const [brand, own] of Object.entries(BRAND_NAMES)) {
    if (own.some((d) => host === d || host.endsWith(`.${d}`))) continue;
    // The brand as a name of its own in front of someone else's domain (paypal.example.com), or next to a sign-in word in
    // the domain's own name (paypal-login.com). A bare brand name as the whole domain (paypal.xyz) is left alone: some brands do
    // hold their name under other endings, and a warning that cries wolf teaches people to click past it.
    if (s.subs.some((l) => l.split("-").includes(brand))) return true;
    const words = s.label.split("-");
    if (words.includes(brand) && words.length > 1 && words.some((w) => LURE_WORDS.has(w))) return true;
  }
  return false;
}

/**
 * Look at an address. `allowed` holds the hosts the person already chose to open anyway; those are not checked again. A
 * malformed address, a non-web scheme or an unparsable host comes back ok: this check only warns on what it can read.
 */
export function checkLink(url: string, opts: { allowed?: ReadonlySet<string> } = {}): LinkVerdict {
  if (typeof url !== "string" || !/^https?:/i.test(url)) return { ok: true };
  const u = parseUrl(url);
  if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) return { ok: true };
  const host = u.host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!host || opts.allowed?.has(host)) return { ok: true };
  if (badHost(host)) return { ok: false, why: "known_bad", host };
  if (IPV4.test(host) || host.startsWith("[")) {
    if (!isPrivateIp(host) && LOGIN_PATH_RE.test(`${u.pathname}${u.search}`.toLowerCase())) return { ok: false, why: "ip_login", host };
    return { ok: true };
  }
  if (host.split(".").some(isLookalikeLabel)) return { ok: false, why: "mixed_script", host };
  if (brandIn(host)) return { ok: false, why: "brand_in_host", host };
  return { ok: true };
}
