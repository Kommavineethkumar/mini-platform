import { isOldLogin } from "./age";
export interface Item { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean; /** Unix ms of the last change to anything on it. */ updatedAt?: number }
export type Filter = "all" | "login" | "api_key" | "note" | "totp" | "old";
const passes = (item: Item, filter: Filter): boolean => filter === "all" || (filter === "totp" ? item.hasTotp : filter === "old" ? isOldLogin(item) : item.kind === filter);
export function filterItems(items: Item[], query: string, filter: Filter): Item[] {
  const q = query.trim().toLocaleLowerCase();
  return items.filter(item => passes(item, filter) && [item.name, item.site, item.username].some(value => value?.toLocaleLowerCase().includes(q)));
}

/** "Nothing matches “bank”", "No API keys match “bank”", "No 2FA items yet": says what was looked for, in plain words. */
export function noMatchTitle(query: string, filterName: string): string {
  const q = query.trim();
  // "Logins" reads "logins" mid-sentence; a name that starts with a short form ("API keys", "2FA") keeps its capitals.
  const what = filterName === "2FA" ? "2FA items" : /^[A-Z0-9]{2}/.test(filterName) ? filterName : filterName.charAt(0).toLocaleLowerCase() + filterName.slice(1);
  if (q && what) return `No ${what} match “${q}”`;
  if (q) return `Nothing matches “${q}”`;
  return what ? `No ${what} here` : "No matches found";
}
/** "https://www.github.com/login" reads "github.com" in the list; anything that isn't a web address is shown as saved. */
export function siteLabel(site: string): string {
  try {
    const host = new URL(site.trim()).hostname;
    return host ? host.replace(/^www\./, "") : site;
  } catch { return site; }
}
/** The address Open site goes to: a web page only, "github.com" as https. Null for anything else a site field can hold. */
export function siteUrl(site: string | undefined): string | null {
  const text = site?.trim() ?? "";
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/:]+:\d/.test(text) ? text : `https://${text}`);
    // A sign-in name or password written into an address stays out of the Browser's address bar and history.
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && /\.|^localhost$/.test(url.hostname) ? url.href : null;
  } catch { return null; }
}
export const kindLabel = (kind: string): string => kind === "login" ? "Login" : kind === "api_key" ? "API key" : "Secure note";
const filterOrder: Filter[] = ["login", "api_key", "note", "totp", "old"];
// A chip is offered only when it would split the list (some items match, not all); the chosen one always stays. "old" also
// shows when every login is: it is there to say so.
export function visibleFilters(items: Item[], selected: Filter): Filter[] {
  return ["all", ...filterOrder.filter(f => {
    if (f === selected) return true;
    const n = items.filter(item => passes(item, f)).length;
    return n > 0 && (f === "old" || n < items.length);
  })];
}
export const groups = { lower: "abcdefghijklmnopqrstuvwxyz", upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", digits: "0123456789", symbols: "!@#$%^&*()-_=+" };
export type Group = keyof typeof groups;
const words = "acorn amber anchor apple arch arrow aspen atlas bamboo bay beach birch bloom blue breeze brook cedar cherry cloud clover coral cove dawn dune elm ember fern field finch flame flint forest frost garden glade gold harbor hazel hill honey island ivy jade lake leaf lemon light maple meadow moon moss north ocean olive orbit otter pearl pine rain reed river robin rose sage shore sky snow stone sun tide willow".split(" ");
// Rejection sampling over batched random bytes avoids modulo bias while minimizing CSPRNG calls.
function randomIndices(count: number, size: number): number[] {
  const limit = 256 - (256 % size);
  const result: number[] = [];
  const buf = new Uint8Array(Math.min(256, Math.max(count * 2, 16)));
  while (result.length < count) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && result.length < count; i++) {
      const b = buf[i]!;
      if (b < limit) result.push(b % size);
    }
  }
  return result;
}
/** Characters that are hard to tell apart when a password is read off a screen and typed by hand: l, I and 1, O, o and 0. */
const LOOKALIKES = /[lI1Oo0]/g;
/** The characters a password is drawn from: one string for each chosen kind, without the look-alikes when asked. */
export function alphabets(selected: Group[], easyToRead = false): string[] {
  return selected.map(group => easyToRead ? groups[group].replace(LOOKALIKES, "") : groups[group]);
}
/**
 * A random password. Sites that ask for "a number and a symbol" refuse one that happens to have none, so a password that lacks a
 * chosen kind is drawn again as a whole: every password that does have them all stays equally likely.
 */
export function generatePassword(length: number, selected: Group[], easyToRead = false): string {
  const kinds = alphabets(selected, easyToRead);
  const alphabet = kinds.join("");
  if (!alphabet || !Number.isInteger(length) || length < 1) return "";
  const draw = () => randomIndices(length, alphabet.length).map(i => alphabet.charAt(i));
  for (;;) {
    const drawn = draw();
    // Too short to hold one of each: as it comes.
    if (length < kinds.length || kinds.every(kind => drawn.some(char => kind.includes(char)))) return drawn.join("");
  }
}
/** Random words joined by hyphens. `forSites` starts each word with a capital and ends with a digit, for sites that ask for them. */
export function generatePassphrase(count: number, forSites = false): string {
  if (!Number.isInteger(count) || count < 1) return "";
  const picked = randomIndices(count, words.length).map(i => words[i] ?? "");
  if (!forSites) return picked.join("-");
  return `${picked.map(word => word.charAt(0).toUpperCase() + word.slice(1)).join("-")}-${randomIndices(1, 10)[0]}`;
}
export function entropy(length: number, alphabetSize: number): number { return alphabetSize > 1 ? length * Math.log2(alphabetSize) : 0; }
export function passphraseEntropy(count: number): number { return entropy(count, words.length); }
export function strength(bits: number): string { return bits < 40 ? "Weak" : bits < 60 ? "Fair" : bits < 80 ? "Strong" : "Excellent"; }
