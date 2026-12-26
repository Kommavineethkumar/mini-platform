// Saved groups: a name and a few rules. Who is in one is worked out from the cards each time it is looked at and never kept, so
// a card that changes joins or leaves by itself. Pure: the worker checks with it, the view shows with it.
import { LIMITS, type Contact, type GroupDraft, type Rule, type SavedGroup } from "../types";
import { cleanTag, oneLine } from "./clean";
import { readDay } from "./days";
import { compareNames, fold, nameWords } from "./keys";
import { companyKey } from "./order";

/** Rules that ask for a word, and those that are only on or off. Both in the order a group is said in. */
const WORDED = ["tag", "company", "place"] as const;
export const PLAIN = ["starred", "birthday", "nophone", "noemail"] as const;
export type PlainKind = (typeof PLAIN)[number];
const KINDS: readonly Rule["kind"][] = [...WORDED, ...PLAIN];

/** Scripts that write words without a space between them: there a place can stand anywhere in an address. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Whole words, next to each other: "York" is in "12 Mill Lane, York" and "Rome" is not in "Jerome Avenue". */
function inAddress(address: string, place: string): boolean {
  const wanted = nameWords(place).join(" "), there = nameWords(address).join(" ");
  return wanted !== "" && (UNSPACED.test(place) ? there.replace(/ /g, "").includes(wanted.replace(/ /g, "")) : ` ${there} `.includes(` ${wanted} `));
}

/** `month`: 1 to 12, the one it is now where the person is. */
function follows(c: Contact, rule: Rule, month: number): boolean {
  switch (rule.kind) {
    case "tag": return c.tags.some((t) => fold(t) === fold(rule.value));
    case "company": { const key = companyKey(rule.value); return key !== "" && companyKey(c.company) === key; }
    case "place": return c.addresses.some((a) => inAddress(a.value, rule.value));
    case "starred": return c.starred === true;
    case "birthday": return c.birthday?.month === month;
    case "nophone": return !c.phones.some((d) => d.value.trim());
    case "noemail": return !c.emails.some((d) => d.value.trim());
  }
}

/** Who is in it now, in the order they came. `today` is "YYYY-MM-DD". Without a rule there is nobody, never everybody. */
export function inGroup(people: readonly Contact[], { rules, any }: Pick<GroupDraft, "rules" | "any">, today: string): Contact[] {
  if (!rules.length) return [];
  const month = readDay(today)?.month ?? 0;
  return people.filter((c) => (any ? rules.some((r) => follows(c, r, month)) : rules.every((r) => follows(c, r, month))));
}

// ---------------------------------------------------------------- in words
export const PLAIN_WORDS: Record<PlainKind, string> = { starred: "Starred", birthday: "Birthday this month", nophone: "No phone number", noemail: "No email address" };
const small = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function ruleSaid(rule: Rule): string {
  switch (rule.kind) {
    case "tag": return `tagged ${rule.value}`;
    case "company": return `works at ${rule.value}`;
    case "place": return `address in ${rule.value}`;
    default: return small(PLAIN_WORDS[rule.kind]);
  }
}
/** "Tagged choir and address in York". */
export function rulesSaid({ rules, any }: Pick<GroupDraft, "rules" | "any">): string {
  const all = inOrder(rules).map(ruleSaid), last = all.pop() ?? "";
  const said = all.length ? `${all.join(", ")} ${any ? "or" : "and"} ${last}` : last;
  return said.charAt(0).toUpperCase() + said.slice(1);
}
/** What a group is called when the person gives it no name: "choir, York". */
export function nameFor(rules: readonly Rule[]): string {
  const name = inOrder(rules).map((r) => ("value" in r ? r.value : PLAIN_WORDS[r.kind])).join(", ");
  return name.length > LIMITS.groupName ? `${name.slice(0, LIMITS.groupName - 1).trimEnd()}…` : name;
}
const inOrder = (rules: readonly Rule[]): Rule[] => [...rules].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));

export const byGroupName = (groups: readonly SavedGroup[]): SavedGroup[] => [...groups].sort((a, b) => compareNames(a.name, b.name) || a.createdAt - b.createdAt);
export const sameGroupName = (a: string, b: string): boolean => fold(a).trim() === fold(b).trim();

// ---------------------------------------------------------------- checking
const isBag = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function cleanRule(v: unknown): Rule | null {
  const kind = isBag(v) ? v.kind : undefined;
  const plain = PLAIN.find((k) => k === kind);
  if (plain) return { kind: plain };
  const worded = WORDED.find((k) => k === kind);
  if (!worded || !isBag(v)) throw new Error("One of the rules of this group cannot be read.");
  if (typeof v.value !== "string") throw new Error("One of the rules of this group has no word to look for.");
  const value = worded === "tag" ? cleanTag(v.value) : oneLine(v.value);
  if (value.length > LIMITS.short) throw new Error(`Keep what a group looks for to ${LIMITS.short} characters.`);
  return value ? { kind: worded, value } : null;
}

/** Checks a group and answers a tidy copy, or throws a sentence for the person. Without a name it is called after its rules. */
export function cleanGroup(v: unknown): GroupDraft {
  if (!isBag(v) || !Array.isArray(v.rules)) throw new Error("That is not a group.");
  if (v.rules.length > LIMITS.groupRules) throw new Error(`A group can have up to ${LIMITS.groupRules} rules.`);
  const rules = new Map<string, Rule>();
  for (const row of v.rules) {
    const rule = cleanRule(row);
    // Several tags can be asked for; of anything else there is one.
    if (rule) rules.set(rule.kind === "tag" ? `tag ${fold(rule.value)}` : rule.kind, rule);
  }
  if (!rules.size) throw new Error("Choose who is in the group first.");
  const name = typeof v.name === "string" ? oneLine(v.name) : "";
  if (name.length > LIMITS.groupName) throw new Error(`Keep the name of a group to ${LIMITS.groupName} characters.`);
  const all = inOrder([...rules.values()]);
  return { name: name || nameFor(all), rules: all, ...(v.any === true && all.length > 1 ? { any: true as const } : {}) };
}

/**
 * A group as it was stored, or null when it cannot be read. One with a rule this Mini does not know is left out whole: without
 * that rule more people would be in it, and mail could go to the wrong ones. It stays stored for a Mini that knows it.
 */
export function readGroup(v: unknown, id: string): SavedGroup | null {
  if (!isBag(v) || v.id !== id || typeof v.createdAt !== "number" || typeof v.updatedAt !== "number") return null;
  try { return { ...cleanGroup(v), id, createdAt: v.createdAt, updatedAt: v.updatedAt }; } catch { return null; }
}
export const isGroupId = (v: unknown): v is string => typeof v === "string" && /^g_[a-z0-9]{16}$/.test(v);
