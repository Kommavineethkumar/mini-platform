// The orders the list can stand in, and the heading each person is under: by first name, by last name, by company, or by when
// they were added. Nothing is guessed: where a name does not say which part is the last name, the whole name counts. Pure.
import type { Contact } from "../types";
import { byName, fold, initialOf, nameWords } from "./keys";

export type Order = "first" | "last" | "company" | "added";
export const ORDERS: { id: Order; label: string }[] = [
  { id: "first", label: "First name" }, { id: "last", label: "Last name" }, { id: "company", label: "Company" }, { id: "added", label: "Added last" },
];
export const orderOf = (v: unknown): Order => ORDERS.find((o) => o.id === v)?.id ?? "first";

/** `everyone`: the ids a press on the heading selects. Only a company has them. */
export interface Group { key: string; label: string; people: Contact[]; everyone?: string[] }

// ---------------------------------------------------------------- last names
/** A letter of a script whose names do not reliably end with the family name (王小明, 山田 太郎, 김 민수), or often have none (Tamil). */
const WHOLE = /[^\P{L}\p{Script=Common}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}]/u;
/** Letters only Vietnamese has: there the family name comes first ("Nguyễn Văn An"). */
const VIETNAMESE = /[ơư\u1ea0-\u1ef9]/i;
/** Small words that belong to the last name after them, written small ("de la Cruz", "van der Berg", "بن سلمان"). */
const SMALL = new Set("de del della dello di da do dos das du des la las le les lo los van von der den het ter ten te 't ’t zu zur zum af av bin bint ibn ben abu al el ul ud بن بنت ابن ابو أبو آل".split(" "));
/** Those that are not a name of their own when written with a capital ("Robert De Niro", but "Ram Das Sharma"). */
const CAPITAL = new Set("de del della di da dos du la le van von der den ter ten bin bint ibn abu al el st st.".split(" "));
const AND = new Set(["y", "e"]);
const AFTER = /^(?:jr|sr|ii|iii|iv|phd|md|mba|esq)$/;
/** One letter, or letters with full stops: "R", "K.S." */
const INITIALS = /^(?:\p{L}\p{M}*\.)*\p{L}\p{M}*\.?$/u;

const bare = (word: string): string => fold(word).replace(/\./g, "");
const small = (word: string): boolean => { const low = word.toLowerCase(); return (word === low ? SMALL : CAPITAL).has(low); };

/** The words of a name as they are written: without what stands in brackets, and without a word that has no letter in it. */
export const nameParts = (name: string): string[] =>
  name.replace(/[([（［][^)\]）］]*[)\]）］]/g, " ").split(/\s+/).filter((word) => /\p{L}/u.test(word));

/** The part of a name it is ordered by under "Last name". The whole name when it has one word, or when there is no telling. */
export function lastPart(name: string): string {
  const whole = name.trim();
  if (WHOLE.test(whole.replace(/[([（［][^)\]）］]*[)\]）］]/g, "")) || VIETNAMESE.test(whole)) return whole;
  const comma = whole.search(/[,،]/);
  let words = nameParts(comma < 0 ? whole : whole.slice(0, comma));
  // "Rao, Asha" has the last name in front. "Asha Rao, PhD" does not, and "Asha Rao, Northlight" could be anything.
  if (comma >= 0 && !nameParts(whole.slice(comma + 1)).every((word) => AFTER.test(bare(word.replace(/,/g, ""))))) return words.length === 1 || (words[0] && small(words[0])) ? words.join(" ") : whole;
  while (words.length > 2 && AFTER.test(bare(words[words.length - 1] as string))) words = words.slice(0, -1);
  const last = words[words.length - 1];
  if (words.length < 2 || !last || INITIALS.test(last)) return whole;
  let at = words.length - 1;
  while (at > 1 && small(words[at - 1] as string)) at--;
  // "de la Cruz" alone is all of it; "Van Morrison" is not.
  if (at === 1 && words[0] === words[0]?.toLowerCase() && small(words[0] ?? "")) at = 0;
  // "José Ortega y Gasset"
  if (at === words.length - 1 && at > 2 && AND.has(words[at - 1] as string)) at -= 2;
  return words.slice(at).join(" ").replace(/^[^\p{L}\p{N}]+/u, "");
}

/** The same for a card: one that is a business ("Harbour Clinic" at Harbour Clinic) has no last name. */
export const lastNameOf = (c: Pick<Contact, "name" | "company">): string =>
  c.company && companyKey(c.company) === companyKey(c.name) ? c.name : lastPart(c.name);

// ---------------------------------------------------------------- companies
/** What a company may write after its name to say which kind it is. Words that are also part of a name ("Spa", "AS") are left out. */
const KIND = new Set("inc incorporated ltd limited llc llp plc corp corporation co gmbh ag kg ug pvt pty pte bhd sdn bv nv sa srl sarl oy".split(" "));
const KIND_CJK = /^(?:株式会社|有限会社)|(?:株式会社|有限会社|(?:股份)?有限(?:责任)?公司)$/u;

/** What two companies are compared by: without case, accents, points and what kind of company it is. "" when there is none. */
export function companyKey(company: string | undefined): string {
  if (!company?.trim()) return "";
  // "S.A." is one word.
  const text = company.replace(/(?<![\p{L}\p{N}])\p{L}(?:\.\p{L})+(?![\p{L}\p{N}])/gu, (s) => s.replace(/\./g, ""));
  const words = nameWords(text);
  let n = words.length;
  while (n > 1 && (KIND.has(words[n - 1] as string) || (words[n - 1] === "private" && n < words.length))) n--;
  const key = words.slice(0, n).join(" ");
  return key.replace(KIND_CJK, "").trim() || key || fold(company).trim();
}

export interface Company { key: string; /** As most cards write it. */ name: string; count: number }

/** Every company on the cards, by its key. */
export function companiesOf(people: readonly Contact[]): Map<string, Company> {
  const written = new Map<string, Map<string, number>>();
  for (const { company } of people) {
    const key = companyKey(company), as = company?.trim() ?? "";
    if (!key) continue;
    const ways = written.get(key) ?? new Map<string, number>();
    written.set(key, ways.set(as, (ways.get(as) ?? 0) + 1));
  }
  /** Between two spellings used as often, not the one all in capitals or all in small letters. */
  const plain = (s: string) => Number(s === s.toUpperCase() || s === s.toLowerCase());
  return new Map([...written].map(([key, ways]) => {
    const [first] = [...ways].sort((a, b) => b[1] - a[1] || plain(a[0]) - plain(b[0]) || (a[0] < b[0] ? -1 : 1));
    return [key, { key, name: first?.[0] ?? "", count: [...ways.values()].reduce((a, b) => a + b, 0) }];
  }));
}

// ---------------------------------------------------------------- the list
const DAYS: { key: string; label: string; days: number }[] = [
  { key: "week", label: "Last 7 days", days: 7 }, { key: "month", label: "Last 30 days", days: 30 }, { key: "earlier", label: "Earlier", days: Number.POSITIVE_INFINITY },
];
/** The start of the day `days - 1` days before `today` (YYYY-MM-DD, local), so that 7 is today and the six days before it. */
const since = (today: string, days: number): number => {
  const [y = 1970, m = 1, d = 1] = today.split("-").map(Number);
  return Number.isFinite(days) ? new Date(y, m - 1, d - days + 1).getTime() : Number.NEGATIVE_INFINITY;
};

function gather(people: Contact[], under: (c: Contact) => { key: string; label: string }): Group[] {
  const groups = new Map<string, Group>();
  for (const c of people) {
    const { key, label } = under(c), has = groups.get(key);
    if (has) has.people.push(c); else groups.set(key, { key, label, people: [c] });
  }
  return [...groups.values()];
}
const letter = (name: string) => { const key = initialOf({ name }); return { key, label: key }; };

/**
 * The list under its headings: starred people first in every order, then the rest. By letter, what has no letter ("#") comes
 * last; companies stand by name with "No company" at the end; the days start with the newest.
 * `companies`: everyone's, so that a heading is written the same while only some people are shown.
 */
export function groupPeople(people: Contact[], order: Order = "first", o: { today?: string; companies?: ReadonlyMap<string, Company> } = {}): Group[] {
  const lasts = new Map<Contact, string>();
  const last = (c: Contact): string => { let s = lasts.get(c); if (s === undefined) { s = lastNameOf(c); lasts.set(c, s); } return s; };
  let sorted = byName(people);
  if (order === "last") sorted = byName(sorted, last);
  else if (order === "added") sorted.sort((a, b) => b.createdAt - a.createdAt);
  const starred = sorted.filter((c) => c.starred), rest = sorted.filter((c) => !c.starred);
  let groups: Group[];
  if (order === "added") {
    const marks = DAYS.map((d) => ({ ...d, from: since(o.today ?? "", d.days) }));
    groups = gather(rest, (c) => marks.find((d) => c.createdAt >= d.from) ?? { key: "earlier", label: "Earlier" });
  } else if (order === "company") {
    const names = o.companies ?? companiesOf(people), at = new Map<string, string[]>();
    const keys = new Map(sorted.map((c) => [c, companyKey(c.company)]));
    for (const [c, key] of keys) if (key) { const has = at.get(key); if (has) has.push(c.id); else at.set(key, [c.id]); }
    const here = gather(rest, (c) => { const key = keys.get(c) ?? ""; return key ? { key: `at ${key}`, label: names.get(key)?.name ?? c.company ?? "" } : { key: "none", label: "No company" }; });
    for (const g of here) if (g.key !== "none") g.everyone = at.get(g.key.slice(3));
    groups = [...byName(here.filter((g) => g.everyone).map((group) => ({ group, name: group.label }))).map((x) => x.group), ...here.filter((g) => !g.everyone)];
  } else groups = gather(rest, (c) => letter(order === "last" ? last(c) : c.name));
  return starred.length ? [{ key: "starred", label: "Starred", people: starred }, ...groups] : groups;
}
