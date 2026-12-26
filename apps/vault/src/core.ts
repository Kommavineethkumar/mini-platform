import { isOldLogin } from "./age";
import { WORDS } from "./wordlist";
export interface Item { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean; /** Unix ms of the last change to anything on it. */ updatedAt?: number; /** A login's password is at least this old. Not known for one that an older Mini saved and nobody touched since. */ passwordChangedAt?: number; /** How many earlier passwords Mini keeps with it. */ earlierPasswords?: number; /** A login with notes saved on it. Their words stay in the vault. */ hasNotes?: boolean; favourite?: boolean; tags?: string[] }
export type Filter = "all" | "login" | "api_key" | "note" | "totp" | "old";
const passes = (item: Item, filter: Filter): boolean => filter === "all" || (filter === "totp" ? item.hasTotp : filter === "old" ? isOldLogin(item) : item.kind === filter);
/** As it is looked for: without capitals, accents and hyphens, so "wifi" finds "Wi-Fi" and "cafe" finds "Café". */
const plain = (text = ""): string => text.normalize("NFD").replace(/[\p{M}\u2010\u2011-]/gu, "").toLocaleLowerCase();
/** The words of a search. Each has to be somewhere on an item, in any order and in any of its lines. */
export const searchWords = (query: string): string[] => plain(query).split(/\s+/).filter(Boolean);
const matchesQuery = (item: Item, words: string[]): boolean => {
  if (!words.length) return true;
  const tags = (item.tags ?? []).map(plain), text = `${plain(item.name)}\n${plain(item.site)}\n${plain(item.username)}\n${tags.join("\n")}`;
  // "#work" looks only among the tags.
  return words.every(word => word.length > 1 && word.startsWith("#") ? tags.some(tag => tag.startsWith(word.slice(1))) : text.includes(word));
};
export function filterItems(items: Item[], query: string, filter: Filter): Item[] {
  const words = searchWords(query);
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (passes(item, filter) && matchesQuery(item, words)) out.push(item);
  }
  return out;
}
/** Single-pass counts for every requested chip under `query`. */
export function countFilterChips(items: Item[], query: string, chips: readonly Filter[]): Partial<Record<Filter, number>> {
  const counts: Partial<Record<Filter, number>> = {};
  for (let i = 0; i < chips.length; i++) counts[chips[i]] = 0;
  const words = searchWords(query);
  const wantAll = counts.all !== undefined;
  const wantLogin = counts.login !== undefined;
  const wantApiKey = counts.api_key !== undefined;
  const wantNote = counts.note !== undefined;
  const wantTotp = counts.totp !== undefined;
  const wantOld = counts.old !== undefined;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!matchesQuery(item, words)) continue;
    if (wantAll) counts.all!++;
    if (wantLogin && item.kind === "login") counts.login!++;
    else if (wantApiKey && item.kind === "api_key") counts.api_key!++;
    else if (wantNote && item.kind === "note") counts.note!++;
    if (wantTotp && item.hasTotp) counts.totp!++;
    if (wantOld && isOldLogin(item)) counts.old!++;
  }
  return counts;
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
/** The line under a name in the list: the site, or for a login named after its site the username, which the name does not say. */
export function itemLine(item: Pick<Item, "name" | "site" | "username" | "kind">): string {
  const site = item.site ? siteLabel(item.site) : "";
  if (item.kind === "login" && site && item.name.toLowerCase() === site.toLowerCase()) return item.username || kindLabel(item.kind);
  return site || item.username || (item.kind === "login" ? kindLabel(item.kind) : "");
}
const looksLike = (item: Item): string => `${item.kind}\n${item.name}\n${itemLine(item)}`.toLocaleLowerCase();
/**
 * The items whose username belongs in their line: two that read the same without it, and one that a search found by its username
 * alone, which would otherwise stand there with nothing of what was typed.
 */
export function withUsername(items: Item[], query: string): Set<string> {
  const times = new Map<string, number>();
  for (const item of items) times.set(looksLike(item), (times.get(looksLike(item)) ?? 0) + 1);
  const words = searchWords(query);
  const says = (item: Item) => !!item.username?.trim() && itemLine(item) !== item.username
    && ((times.get(looksLike(item)) ?? 0) > 1 || (words.length > 0 && !matchesQuery({ ...item, username: undefined }, words) && matchesQuery(item, words)));
  return new Set(items.filter(says).map(item => item.id));
}
/** The login that is there already for a site and username being typed, letter case aside. None while either is missing. */
export function sameLogin(site: string, username: string, items: Item[]): Item | undefined {
  const host = siteLabel(typedSite(site) ?? "").toLowerCase(), user = username.trim().toLowerCase();
  if (!host || !user) return undefined;
  return items.find(item => item.kind === "login" && (item.username ?? "").trim().toLowerCase() === user && siteLabel(typedSite(item.site ?? "") ?? "").toLowerCase() === host);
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
/** A site as a person types it, "github.com" or a whole address, as the address that is saved. Null when it is no address at all. */
export function typedSite(text: string): string | null {
  const site = text.trim();
  // Another app's own address ("android://…") is kept as it is, as before.
  if (/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(site)) return site;
  return !/\s/.test(site) && siteUrl(site) ? `https://${site}` : null;
}
/** The name a login gets when none is typed: its site, and whose it is when the vault has another one there. */
export function loginName(site: string, username: string, items: Item[]): string {
  const name = siteLabel(site);
  const user = username.trim();
  return name && user && items.some(item => item.name.toLowerCase() === name.toLowerCase()) ? `${name} (${user})` : name;
}
export const kindLabel = (kind: string): string => kind === "login" ? "Login" : kind === "api_key" ? "API key" : "Secure note";
/** The colour of each kind beside its name in the list (the kit's mini-tone). */
export const kindTone = (kind: string): "blue" | "amber" | "violet" => kind === "login" ? "blue" : kind === "api_key" ? "amber" : "violet";
export const kindIcon = (kind: string): string => kind === "login" ? "globe" : kind === "api_key" ? "key" : "note";
const filterOrder: Filter[] = ["login", "api_key", "note", "totp", "old"];
// A chip is offered only when it would split the list (some items match, not all); the chosen one always stays. "old" also
// shows when every login is: it is there to say so.
export function visibleFilters(items: Item[], selected: Filter): Filter[] {
  const total = items.length;
  let login = 0, apiKey = 0, note = 0, totp = 0, old = 0;
  for (let i = 0; i < total; i++) {
    const item = items[i];
    if (item.kind === "login") login++;
    else if (item.kind === "api_key") apiKey++;
    else if (item.kind === "note") note++;
    if (item.hasTotp) totp++;
    if (isOldLogin(item)) old++;
  }
  const byFilter: Record<Exclude<Filter, "all">, number> = { login, api_key: apiKey, note, totp, old };
  const out: Filter[] = ["all"];
  for (let i = 0; i < filterOrder.length; i++) {
    const f = filterOrder[i] as Exclude<Filter, "all">;
    if (f === selected) { out.push(f); continue; }
    const n = byFilter[f];
    if (n > 0 && (f === "old" || n < total)) out.push(f);
  }
  return out;
}
export const groups = { lower: "abcdefghijklmnopqrstuvwxyz", upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", digits: "0123456789", symbols: "!@#$%^&*()-_=+" };
export type Group = keyof typeof groups;
// Rejection sampling over batched random numbers avoids modulo bias while minimizing CSPRNG calls. Sixteen bits each, so a
// list longer than 256 can be drawn from evenly.
function randomIndices(count: number, size: number): number[] {
  const limit = 65536 - (65536 % size);
  const result: number[] = [];
  const buf = new Uint16Array(Math.min(256, Math.max(count * 2, 16)));
  while (result.length < count) {
    crypto.getRandomValues(buf);
    for (const drawn of buf) {
      if (result.length === count) break;
      if (drawn < limit) result.push(drawn % size);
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
  const picked = randomIndices(count, WORDS.length).map(i => WORDS[i] ?? "");
  if (!forSites) return picked.join("-");
  return `${picked.map(word => word.charAt(0).toUpperCase() + word.slice(1)).join("-")}-${randomIndices(1, 10)[0]}`;
}
export function entropy(length: number, alphabetSize: number): number { return alphabetSize > 1 ? length * Math.log2(alphabetSize) : 0; }
export function passphraseEntropy(count: number): number { return entropy(count, WORDS.length); }
export function strength(bits: number): string { return bits < 40 ? "Weak" : bits < 60 ? "Fair" : bits < 80 ? "Strong" : "Excellent"; }
/** What a passphrase is worth, in words: the random password it is as hard to guess as, and how many words to take when that is little. */
export function passphraseWorth(count: number, forSites = false): string {
  const bits = passphraseEntropy(count) + (forSites ? Math.log2(10) : 0);
  const alike = Math.floor(bits / Math.log2(Object.values(groups).join("").length));
  return `Each word is picked at random from ${WORDS.length.toLocaleString("en-US")}, so this is as hard to guess as ${alike} random characters.${bits < 60 ? " Use 6 words or more for anything that matters." : ""}`;
}
