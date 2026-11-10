export interface Item { id: string; kind: string; name: string; site?: string; username?: string; hasTotp: boolean }
export type Filter = "all" | "login" | "api_key" | "note" | "totp";
export function filterItems(items: Item[], query: string, filter: Filter): Item[] {
  const q = query.trim().toLocaleLowerCase();
  return items.filter(item => (filter === "all" || (filter === "totp" ? item.hasTotp : item.kind === filter)) && [item.name, item.site, item.username].some(value => value?.toLocaleLowerCase().includes(q)));
}
export const groups = { lower: "abcdefghijklmnopqrstuvwxyz", upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", digits: "0123456789", symbols: "!@#$%^&*()-_=+" };
export type Group = keyof typeof groups;
const words = "acorn amber anchor apple arch arrow aspen atlas bamboo bay beach birch bloom blue breeze brook cedar cherry cloud clover coral cove dawn dune elm ember fern field finch flame flint forest frost garden glade gold harbor hazel hill honey island ivy jade lake leaf lemon light maple meadow moon moss north ocean olive orbit otter pearl pine rain reed river robin rose sage shore sky snow stone sun tide willow".split(" ");
// Rejection sampling avoids modulo bias for alphabets whose size is not a power of two.
function randomIndex(size: number): number {
  const limit = 256 - 256 % size;
  const byte = new Uint8Array(1);
  do { crypto.getRandomValues(byte); } while (byte[0]! >= limit);
  return byte[0]! % size;
}
export function generatePassword(length: number, selected: Group[]): string {
  const alphabet = selected.map(group => groups[group]).join("");
  if (!alphabet || !Number.isInteger(length) || length < 1) return "";
  return Array.from({ length }, () => alphabet[randomIndex(alphabet.length)]).join("");
}
export function generatePassphrase(count: number): string {
  if (!Number.isInteger(count) || count < 1) return "";
  return Array.from({ length: count }, () => words[randomIndex(words.length)]).join("-");
}
export function entropy(length: number, alphabetSize: number): number { return alphabetSize > 1 ? length * Math.log2(alphabetSize) : 0; }
export function passphraseEntropy(count: number): number { return entropy(count, words.length); }
export function strength(bits: number): string { return bits < 40 ? "Weak" : bits < 60 ? "Fair" : bits < 80 ? "Strong" : "Excellent"; }
