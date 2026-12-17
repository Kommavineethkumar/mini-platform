export interface Item { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean }
export type Filter = "all" | "login" | "api_key" | "note" | "totp";
export function filterItems(items: Item[], query: string, filter: Filter): Item[] {
  const q = query.trim().toLocaleLowerCase();
  return items.filter(item => (filter === "all" || (filter === "totp" ? item.hasTotp : item.kind === filter)) && [item.name, item.site, item.username].some(value => value?.toLocaleLowerCase().includes(q)));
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
export const kindLabel = (kind: string): string => kind === "login" ? "Login" : kind === "api_key" ? "API key" : "Secure note";
const filterOrder: Filter[] = ["login", "api_key", "note", "totp"];
// A chip is offered only when it would split the list (some items match, not all); the chosen one always stays.
export function visibleFilters(items: Item[], selected: Filter): Filter[] {
  return ["all", ...filterOrder.filter(f => {
    if (f === selected) return true;
    const n = items.filter(item => f === "totp" ? item.hasTotp : item.kind === f).length;
    return n > 0 && n < items.length;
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
export function generatePassword(length: number, selected: Group[]): string {
  const alphabet = selected.map(group => groups[group]).join("");
  if (!alphabet || !Number.isInteger(length) || length < 1) return "";
  return randomIndices(length, alphabet.length).map(i => alphabet[i]).join("");
}
export function generatePassphrase(count: number): string {
  if (!Number.isInteger(count) || count < 1) return "";
  return randomIndices(count, words.length).map(i => words[i]).join("-");
}
export function entropy(length: number, alphabetSize: number): number { return alphabetSize > 1 ? length * Math.log2(alphabetSize) : 0; }
export function passphraseEntropy(count: number): number { return entropy(count, words.length); }
export function strength(bits: number): string { return bits < 40 ? "Weak" : bits < 60 ? "Fair" : bits < 80 ? "Strong" : "Excellent"; }
