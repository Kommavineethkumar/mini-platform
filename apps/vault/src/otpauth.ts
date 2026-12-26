// What a site gives to set two-factor codes up: a link (otpauth://) or the bare key. Read here so the person sees what it is before it
// is saved; Mini checks it again and makes the codes (crates/mini-caps/src/totp.rs).
import { siteLabel, type Item } from "./core";

export interface Setup { /** What is saved: the link, or the key. */ secret: string; issuer: string; account: string; digits: number; period: number; algorithm: string }
export type ReadSetup = { ok: true; setup: Setup } | { ok: false; why: string };

const KEY = /^[A-Z2-7]+=*$/i;
const no = (why: string): ReadSetup => ({ ok: false, why });
/** Base32 that Mini can use: groups of letters with spaces or hyphens between them are how sites print it. */
function keyOf(text: string): string | null {
  const key = text.replace(/[\s-]/g, "");
  const length = key.replace(/=+$/, "").length;
  // One, three or six letters over a full group of eight cannot be whole bytes.
  return KEY.test(key) && length >= 2 && ![1, 3, 6].includes(length % 8) ? key.toUpperCase() : null;
}

export function readSetup(text: string): ReadSetup {
  const typed = text.trim();
  if (!typed) return no("Paste the setup link or the key first.");
  if (/^otpauth-migration:/i.test(typed)) return no("This is an export of several codes from an authenticator app.");
  if (!/^otpauth:/i.test(typed)) {
    if (/^\d{6}(\d\d)?$/.test(typed.replace(/\s/g, ""))) return no("This looks like a code, not a setup key. The key is longer, with letters, and is shown when 2FA is set up on the site.");
    const key = keyOf(typed);
    return key ? { ok: true, setup: { secret: key, issuer: "", account: "", digits: 6, period: 30, algorithm: "SHA1" } }
      : no("This is not a setup key. A key has only the letters A to Z and the digits 2 to 7, and a link starts with otpauth://.");
  }
  let url: URL;
  try { url = new URL(typed.replace(/^otpauth:\/\//i, "https://")); } catch { return no("This link is not complete. Copy it again from the site."); }
  if (url.hostname.toLowerCase() === "hotp") return no("This site uses codes that count up instead of following the clock. Vault cannot make those yet.");
  if (url.hostname.toLowerCase() !== "totp") return no("Vault cannot read this kind of setup link.");
  const names = new Map<string, string>();
  for (const [name, value] of url.searchParams) { const key = name.toLowerCase(); if (names.has(key) && ["secret", "digits", "period", "algorithm"].includes(key)) return no("This link says the same thing twice, so Vault cannot tell which holds. Copy it again from the site."); names.set(key, value); }
  if (!keyOf(names.get("secret") ?? "")) return no("This link has no key that Vault can read. Copy it again from the site.");
  const digits = Number(names.get("digits") ?? 6), period = Number(names.get("period") ?? 30), algorithm = (names.get("algorithm") ?? "SHA1").toUpperCase().replace("-", "");
  if (digits !== 6 && digits !== 8) return no(`This site uses codes of ${names.get("digits")} digits. Vault can make codes of 6 or 8.`);
  if (!Number.isInteger(period) || period < 5 || period > 3600) return no("This link has a time between codes that Vault cannot use.");
  if (!["SHA1", "SHA256", "SHA512"].includes(algorithm)) return no(`This site makes its codes with ${names.get("algorithm")}. Vault knows SHA1, SHA256 and SHA512.`);
  let label = url.pathname.replace(/^\//, "");
  try { label = decodeURIComponent(label); } catch { /* as it is written */ }
  const colon = label.indexOf(":");
  return { ok: true, setup: { secret: typed.replace(/([?&]algorithm=sha)-(\d)/i, "$1$2"), issuer: (names.get("issuer") || (colon >= 0 ? label.slice(0, colon) : "")).trim(), account: label.slice(colon + 1).trim(), digits, period, algorithm } };
}

/** "6 digits, a new one every 30 seconds": what the codes will be like, and how they are made when that is not the usual way. */
export const setupLine = (s: Setup): string => `${s.digits} digits, a new code every ${s.period} seconds${s.algorithm === "SHA1" ? "" : `, ${s.algorithm}`}`;

const bare = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
/** The logins this may be for, the likeliest first. Only ones that share its site's name or its account. */
export function fitting(setup: Pick<Setup, "issuer" | "account">, logins: readonly Item[]): Item[] {
  return ranked(setup, logins).map(x => x.item);
}
/** The one login that this is for, when that is plain: it has the site's name, and the account too unless it is the only one there. */
export function sureFit(setup: Pick<Setup, "issuer" | "account">, logins: readonly Item[]): Item | undefined {
  const named = ranked(setup, logins).filter(x => x.named), mine = named.filter(x => x.mine);
  return mine.length === 1 ? mine[0]?.item : !mine.length && named.length === 1 && !(setup.account && named[0]?.item.username) ? named[0]?.item : undefined;
}
function ranked(setup: Pick<Setup, "issuer" | "account">, logins: readonly Item[]): { item: Item; n: number; named: boolean; mine: boolean }[] {
  const issuer = bare(setup.issuer), account = setup.account.toLowerCase();
  const worth = (item: Item) => {
    const site = bare(siteLabel(item.site ?? "").split(".").slice(0, -1).join(".")), name = bare(item.name);
    const named = issuer.length > 1 && (site.includes(issuer) || name.includes(issuer) || (site.length > 2 && issuer.includes(site)));
    const mine = !!account && !!item.username && item.username.toLowerCase() === account;
    return { item, named, mine, n: (named ? 4 : 0) + (mine ? (issuer && !named ? 1 : 2) : 0) - ((named || mine) && item.hasTotp ? 0.5 : 0) };
  };
  return logins.map(worth).filter(x => x.n > 0).sort((a, b) => b.n - a.n || a.item.name.localeCompare(b.item.name));
}

/** "123 456", "1234 5678": as it is read out. */
export const grouped = (code: string): string => code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : `${code.slice(0, 3)} ${code.slice(3)}`;
