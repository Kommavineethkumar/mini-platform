// Two cards for one person: finding them, saying why, joining them without losing anything, and working out what an import
// would do. Pure, and close to linear: cards meet through maps of what they share, never by comparing each with each.
import { LIMITS, type Contact, type Detail, type Draft, type Filled, type ImportPlan, type NamedDay, type SamePair, type SameReason } from "../types";
import { joinLabels, oneLine } from "./clean";
import { dayWords } from "./days";
import { addRelated, newNames } from "./links";
import { emailKey, fold, isFullName, nameKey, nameWords, pairKey, phoneCountry, phoneKey, samePhone } from "./keys";
import { zoneName } from "./zones";

export { pairKey };

/** A value on this many cards is a switchboard or a shared inbox, and says nothing about who they are. */
const SHARED = 3;
/** Beyond this many cards of one name, each is offered only with the next, so an odd file cannot make millions of pairs. */
const NAME_ALL = 8;
/** With more people of one name than this, a name says nothing in an import. */
const NAMESAKES = 20;
/** A desk number ("4021") is not a person's number. */
const PHONE_MIN = 7;

/** Whether the name says who it is, rather than being the card's own email or number. */
const nameSays = (d: Draft): boolean => !!d.name.trim() && !d.emails.some((e) => e.value === d.name) && !d.phones.some((p) => p.value === d.name);
/** A name's key when it is enough to go by, or "". */
const fullKey = (d: Draft): string => { const key = nameSays(d) ? nameKey(d.name) : ""; return isFullName(key) ? key : ""; };

const emailKeys = (d: Draft): string[] => [...new Set(d.emails.map((e) => emailKey(e.value)).filter(Boolean))];
const isPersonal = (key: string): boolean => key.replace(/x.*$/, "").replace(/\D/g, "").length >= PHONE_MIN;
const phoneKeys = (d: Draft): string[] => [...new Set(d.phones.map((p) => phoneKey(p.value)).filter(isPersonal))];

function group<T>(rows: readonly T[], keysOf: (row: T) => string[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) for (const key of keysOf(row)) { const at = map.get(key); if (at) at.push(row); else map.set(key, [row]); }
  return map;
}

/** One card is the company the other works at: they share a number because one works for the other. */
const isEmployer = (a: Draft, b: Draft): boolean => {
  const at = (company: Draft, person: Draft): boolean => !!person.company && nameKey(company.name) === nameKey(person.company) && nameKey(company.name) !== nameKey(person.name);
  return at(a, b) || at(b, a);
};

/** Cards that look like one person, one pair for two cards, with the strongest reason. `notSame` holds `pairKey`s to leave out. */
export function samePairs(people: readonly Contact[], notSame: readonly string[]): SamePair[] {
  const done = new Set(notSame), found: SamePair[] = [];
  const offer = (a: Contact, b: Contact, reason: SameReason, value: string): void => {
    const key = pairKey(a.id, b.id);
    if (a.id === b.id || done.has(key)) return;
    done.add(key);
    found.push({ a: a.id, b: b.id, reason, value });
  };
  for (const [key, [a, b, more]] of group(people, emailKeys)) {
    if (b && !more && !isEmployer(a, b)) offer(a, b, "email", a.emails.find((e) => emailKey(e.value) === key)?.value ?? key);
  }
  for (const [key, all] of group(people, phoneKeys)) {
    if (all.length < 2) continue;
    // The same digits in two countries are two numbers.
    const of = (c: Contact): string => c.phones.filter((p) => phoneKey(p.value) === key).map((p) => phoneCountry(p.value)).find(Boolean) ?? "";
    const countries = group(all, (c) => [of(c)]);
    const sets = [...countries.keys()].filter(Boolean).length > 1 ? [...countries.values()] : [all];
    for (const [a, b, more] of sets) {
      if (a && b && !more && !isEmployer(a, b)) offer(a, b, "phone", a.phones.find((p) => phoneKey(p.value) === key)?.value ?? key);
    }
  }
  for (const all of group(people, (c) => [fullKey(c)].filter(Boolean)).values()) {
    all.forEach((a, i) => { for (const b of all.length <= NAME_ALL ? all.slice(i + 1) : all.slice(i + 1, i + 2)) offer(a, b, "name", a.name); });
  }
  return found;
}

// ---------------------------------------------------------------- joining two cards

/** The parts of a card that hold one value, so two cards can disagree on them. */
export type SingleField = "name" | "nickname" | "company" | "role" | "birthday" | "zone";
const SINGLE: SingleField[] = ["name", "nickname", "company", "role", "birthday", "zone"];
const FIELD_WORD: Record<SingleField, string> = { name: "name", nickname: "nickname", company: "company", role: "role", birthday: "birthday", zone: "time zone" };
/** A value two cards disagree on, in words. */
export interface Differing { field: SingleField; keep: string; drop: string }
export type MergeChoice = Partial<Record<SingleField, "keep" | "drop">>;

function inWords(d: Draft, field: SingleField): string {
  if (field === "birthday") return d.birthday ? dayWords(d.birthday) : "";
  if (field === "zone") return d.zone ? zoneName(d.zone) : "";
  return oneLine(d[field] ?? "");
}

/** A card without a name carries its email, number or company in its place (`cleanDraft`). That is not a name to argue about. */
const hasName = (d: Draft): boolean => nameSays(d) && oneLine(d.name) !== d.company;

const sameWords = (a: string, b: string): boolean => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

/** The single values that two cards both have and disagree on. A birthday with its year and the same one without agree. */
export function differs(keep: Draft, drop: Draft): Differing[] {
  return SINGLE.flatMap((field) => {
    const a = inWords(keep, field), b = inWords(drop, field);
    if (!a || !b || sameWords(a, b)) return [];
    if (field === "name" && !(hasName(keep) && hasName(drop))) return [];
    if (field === "birthday" && keep.birthday && drop.birthday && sameYearDay(keep.birthday, drop.birthday)) return [];
    return [{ field, keep: a, drop: b }];
  });
}

type Day = NonNullable<Draft["birthday"]>;
export const sameYearDay = (a: Day, b: Day): boolean => a.month === b.month && a.day === b.day && (a.year === undefined || b.year === undefined || a.year === b.year);

/** A link without the parts that do not change where it goes. The path keeps its case: on many sites it matters. */
function linkKey(s: string): string {
  const bare = s.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
  const slash = bare.indexOf("/");
  return slash < 0 ? bare.toLowerCase() : bare.slice(0, slash).toLowerCase() + bare.slice(slash);
}
const addressKey = (s: string): string => nameWords(s).join(" ");

/** Two lists as one, without repeats. The first list's way of writing a value stays, but a number gains its country code. */
function joinDetails(a: readonly Detail[], b: readonly Detail[], keyOf: (s: string) => string, bothLabels: boolean, isPhone = false): { rows: Detail[]; added: number; codes: number } {
  const rows = a.map((d) => ({ ...d }));
  const at = new Map<string, Detail[]>();
  for (const row of rows) at.set(keyOf(row.value), [...(at.get(keyOf(row.value)) ?? []), row]);
  let added = 0, codes = 0;
  for (const d of b) {
    const key = keyOf(d.value);
    // The same digits under two country codes are two numbers, and both stay.
    const same = (at.get(key) ?? []).find((row) => !isPhone || row.value === d.value || samePhone(row.value, d.value));
    if (!same) {
      const row = { ...d };
      rows.push(row);
      at.set(key, [...(at.get(key) ?? []), row]);
      added++;
      continue;
    }
    if (isPhone && !phoneCountry(same.value) && phoneCountry(d.value)) { same.value = d.value; codes++; }
    const label = bothLabels ? joinLabels(same.label, d.label) : same.label || d.label;
    if (label) same.label = label;
  }
  return { rows, added, codes };
}

function joinDays(a: readonly NamedDay[], b: readonly NamedDay[]): { rows: NamedDay[]; added: number } {
  const rows = a.map((d) => ({ ...d }));
  let added = 0;
  for (const d of b) {
    const same = rows.find((r) => sameWords(r.label, d.label) && sameYearDay(r, d));
    if (!same) { rows.push({ ...d }); added++; }
    else if (same.year === undefined && d.year !== undefined) same.year = d.year;
  }
  return { rows, added };
}

/** The lines of `more` under those of `text`, unless they are there already. */
function addText(text: string | undefined, more: string | undefined, between: string): string {
  const a = text?.trim() ?? "", b = more?.trim() ?? "";
  if (!a || !b) return a || b;
  if (`\n${a}\n`.includes(`\n${b}\n`)) return a;
  if (`\n${b}\n`.includes(`\n${a}\n`)) return b;
  return `${a}${between}${b}`;
}

/** What joining two cards added to the first, counted by the words it is told in. */
type Gains = Map<string, number>;
const GAIN_WORDS: Record<string, [string, string]> = {
  name: ["a name", ""], nickname: ["a nickname", ""], emails: ["an email", "emails"], phones: ["a phone number", "phone numbers"], codes: ["a country code", "country codes"],
  links: ["a link", "links"], addresses: ["an address", "addresses"], company: ["a company", ""], role: ["a role", ""], birthday: ["a birthday", ""], year: ["a birth year", ""], zone: ["a time zone", ""],
  dates: ["a day to remember", "days to remember"], tags: ["a tag", "tags"], about: ["a note", ""], photo: ["a photo", ""], starred: ["a star", ""], related: ["a connection", "connections"],
};
const gainWords = (gains: Gains): string[] => [...Object.keys(GAIN_WORDS), ...SINGLE.map((f) => `other ${f}`)].flatMap((key) => {
  const n = gains.get(key) ?? 0;
  if (!n) return [];
  const [one, many] = GAIN_WORDS[key] ?? [`another ${FIELD_WORD[key.slice(6) as SingleField]}`, ""];
  return [n === 1 || !many ? one : `${n} ${many}`];
});

interface JoinHow {
  choice?: MergeChoice;
  /** How a single value that is not taken is told in the note: "Earlier company: ...", "Another company: ...". */
  word: "Earlier" | "Another";
  /** Merging two cards of the person's own keeps both words for a value; a file does not change theirs. */
  bothLabels: boolean;
  /** Which differing values are worth telling. */
  worth?: (d: Differing) => boolean;
}

/** Joins `b` into `a`. Neither is changed. Everything of both is in the answer, in its own field or as a line of the note. */
function join(a: Draft, b: Draft, { choice = {}, word, bothLabels, worth = () => true }: JoinHow, gains: Gains = new Map()): Draft {
  const gain = (key: string, n = 1): void => { if (n > 0) gains.set(key, (gains.get(key) ?? 0) + n); };
  const lines: { field: SingleField; text: string }[] = [];
  const next: Draft = { ...a };
  const differing = new Map(differs(a, b).map((d) => [d.field, d]));
  for (const field of SINGLE) {
    const other = differing.get(field);
    const take = (): void => { Object.assign(next, { [field]: b[field] }); };
    if (other) {
      if (choice[field] === "drop") take();
      if (worth(other)) lines.push({ field, text: `${word} ${FIELD_WORD[field]}: ${choice[field] === "drop" ? other.keep : other.drop}` });
    } else if (b[field] !== undefined && (a[field] === undefined || a[field] === "" || (field === "name" && !hasName(a) && hasName(b)))) {
      take();
      gain(field);
    } else if (field === "birthday" && a.birthday && a.birthday.year === undefined && b.birthday?.year !== undefined) {
      take();
      gain("year");
    }
  }
  const emails = joinDetails(a.emails, b.emails, emailKey, bothLabels), phones = joinDetails(a.phones, b.phones, (s) => phoneKey(s) || s, bothLabels, true);
  const links = joinDetails(a.links, b.links, linkKey, bothLabels), addresses = joinDetails(a.addresses, b.addresses, (s) => addressKey(s) || s, bothLabels);
  const dates = joinDays(a.dates, b.dates);
  Object.assign(next, { emails: emails.rows, phones: phones.rows, links: links.rows, addresses: addresses.rows, dates: dates.rows });
  for (const [key, n] of [["emails", emails.added], ["phones", phones.added], ["codes", phones.codes], ["links", links.added], ["addresses", addresses.added], ["dates", dates.added]] as const) gain(key, n);
  const tags = new Map(a.tags.map((t) => [fold(t), t]));
  for (const t of b.tags) if (!tags.has(fold(t))) { tags.set(fold(t), t); gain("tags"); }
  next.tags = [...tags.values()];
  if (b.related?.length) {
    next.related = (a.related ?? []).map((r) => ({ ...r }));
    for (const r of b.related) if (addRelated(next.related, r)) gain("related");
  }
  if (b.starred && !a.starred) { next.starred = true; gain("starred"); }
  // The photo that is on the first card stays. A file's picture adds one only where there is none.
  if (!a.photo && !a.picture) {
    if (b.photo) next.photo = b.photo;
    if (b.picture) next.picture = b.picture;
    if (b.photo || b.picture) gain("photo");
  }
  if (!a.from && b.from) next.from = b.from;

  let about = addText(a.about, b.about, "\n\n");
  if (about !== (a.about?.trim() ?? "")) gain("about");
  // A line that is there from an earlier import or merge is not said twice.
  const fresh = lines.filter((line) => !`\n${about}\n`.includes(`\n${line.text}\n`));
  for (const line of fresh) gain(`other ${line.field}`);
  about = addText(about, fresh.map((line) => line.text).join("\n"), "\n\n");
  if (about) next.about = about;
  return next;
}

/** The parts of a contact that a draft has: everything but the id and the times. */
function draftOf({ id: _id, createdAt: _c, updatedAt: _u, ...draft }: Draft & Partial<Contact>): Draft { return draft; }

/**
 * One card from two. `keep` wins where both have a single value, unless `choice` takes the other; what is not taken becomes a
 * line under "about" ("Earlier company: Northwind"), so nothing is lost. The answer can be over the limits when both cards are
 * nearly full: `cleanDraft` then refuses it in words, rather than anything being dropped here.
 */
export const mergeOf = (keep: Draft, drop: Draft, choice: MergeChoice = {}): Draft => join(draftOf(keep), draftOf(drop), { choice, word: "Earlier", bothLabels: true });

// ---------------------------------------------------------------- planning an import

/** Every word of `a` is in `b`; an initial stands for a word it starts. */
const wordsWithin = (a: string[], b: string[]): boolean => a.every((w) => b.some((x) => x === w || (w.length === 1 && x.startsWith(w)) || (x.length === 1 && w.startsWith(x))));

/**
 * Two cards that share an email or a number and are still two people: two full names that do not fit each other (a couple with one
 * landline, two people behind one office inbox), or a company and someone who works there. "Mum" and "Sunita Rao" can be one.
 */
function atOdds(a: Draft, b: Draft): boolean {
  if (isEmployer(a, b)) return true;
  if (!fullKey(a) || !fullKey(b)) return false;
  const x = nameWords(a.name), y = nameWords(b.name);
  return !wordsWithin(x, y) && !wordsWithin(y, x);
}

/** One name, but two people: another email and another number both, or another birthday. */
function contradicts(a: Draft, b: Draft): boolean {
  const apart = (x: string[], y: string[]): boolean => x.length > 0 && y.length > 0 && !x.some((k) => y.includes(k));
  if (a.birthday && b.birthday && !sameYearDay(a.birthday, b.birthday)) return true;
  return apart(emailKeys(a), emailKeys(b)) && apart(phoneKeys(a), phoneKeys(b));
}

const shareNumber = (a: Draft, b: Draft): boolean => a.phones.some((p) => b.phones.some((q) => isPersonal(phoneKey(p.value)) && samePhone(p.value, q.value)));
const shareEmail = (a: Draft, b: Draft): boolean => { const keys = emailKeys(b); return emailKeys(a).some((k) => keys.includes(k)); };

const FILE_JOIN: JoinHow = {
  word: "Another", bothLabels: false,
  // A file that says less ("Asha" for "Asha Rao") has nothing new to tell.
  worth: (d) => d.field === "birthday" || !wordsWithin(nameWords(d.drop), nameWords(d.keep)),
};

/** The same person twice in one file: one name, and an email or a number in common or nothing against it. */
function joinRepeats(drafts: readonly Draft[]): { rows: Draft[]; joined: number } {
  const rows: Draft[] = [], at = new Map<string, number[]>();
  let joined = 0;
  const keysOf = (d: Draft): string[] => {
    const full = fullKey(d);
    return [...emailKeys(d).map((k) => `e ${k}`), ...phoneKeys(d).map((k) => `p ${k}`), ...(full ? [`n ${full}`] : [])];
  };
  for (const draft of drafts) {
    const name = nameSays(draft) ? nameKey(draft.name) : "";
    let into = -1;
    for (const key of keysOf(draft)) {
      // The first few are enough: a name or number on more cards than that is not one person's.
      into = (at.get(key) ?? []).slice(0, NAMESAKES).find((i) => {
        const other = rows[i], otherName = nameSays(other) ? nameKey(other.name) : "";
        if (key.startsWith("n ")) return !contradicts(other, draft);
        // Two names with one number stay two cards, even when one could be short for the other: both are new, and joining is a guess.
        return (!name || !otherName || name === otherName) && !isEmployer(other, draft) && (shareEmail(other, draft) || shareNumber(other, draft));
      }) ?? -1;
      if (into >= 0) break;
    }
    const next = into < 0 ? draft : fits(join(rows[into], draft, FILE_JOIN));
    if (into < 0 || !next) { into = rows.length; rows.push(draft); }
    else { rows[into] = next; joined++; }
    for (const key of keysOf(rows[into])) { const had = at.get(key); if (!had) at.set(key, [into]); else if (!had.includes(into)) had.push(into); }
  }
  return { rows, joined };
}

/** The card, or nothing when it would be over the limits. */
function fits(draft: Draft): Draft | undefined {
  const lists = [draft.emails, draft.phones, draft.links, draft.addresses];
  const ok = lists.every((l) => l.length <= LIMITS.details) && draft.tags.length <= LIMITS.tags && draft.dates.length <= LIMITS.dates && (draft.about?.length ?? 0) <= LIMITS.about;
  return ok ? draft : undefined;
}

/**
 * What importing would do, before anything is written. A draft is someone who is here when it has their email or number and a
 * name that does not say otherwise, or their full name and nothing against it. Then the card here keeps all it says, and gains
 * what it did not have. Every draft is counted once: add + fill + same + joined is the number of drafts. `connected`: the names
 * a person is connected to already, which are nothing new.
 */
export function planImport(drafts: readonly Draft[], people: readonly Contact[], connected: (id: string) => readonly string[] = () => []): ImportPlan {
  const { rows, joined } = joinRepeats(drafts);
  const plan: ImportPlan = { add: [], fill: [], same: 0, joined };
  const byEmail = group(people, emailKeys), byPhone = group(people, phoneKeys), byFull = group(people, (c) => [fullKey(c)].filter(Boolean));
  // An office number on three cards of the file, or on three here, is no one's in particular.
  const sharedOnes = (map: Map<string, Draft[]>): Set<string> => new Set([...map].filter(([, on]) => on.length >= SHARED && new Set(on.map((d) => nameKey(d.name))).size >= SHARED).map(([key]) => key));
  const fileEmail = sharedOnes(group(rows, emailKeys)), filePhone = sharedOnes(group(rows, phoneKeys));
  const tells = (here: Map<string, Contact[]>, file: Set<string>, key: string): Contact[] => {
    const found = here.get(key) ?? [];
    return found.length >= SHARED || file.has(key) ? [] : found;
  };
  const filled = new Map<string, { next: Filled; gains: Gains }>();
  for (const draft of rows) {
    const shared = new Set([
      ...emailKeys(draft).flatMap((k) => tells(byEmail, fileEmail, k)),
      ...phoneKeys(draft).flatMap((k) => tells(byPhone, filePhone, k)).filter((c) => shareNumber(c, draft)),
    ]);
    let found = [...shared].filter((c) => !atOdds(c, draft));
    const full = fullKey(draft);
    const namesakes = byFull.get(full) ?? [];
    if (!found.length && namesakes.length <= NAMESAKES) found = namesakes.filter((c) => !contradicts(c, draft));
    // Several people fit: filling one would be a guess, and filling all would copy one person's details onto others. The card is
    // added as it is, and `samePairs` then offers it beside those it looks like.
    if (found.length !== 1) { plan.add.push(draft); continue; }
    const [{ id, createdAt, updatedAt }] = found;
    const before = filled.get(id);
    const gains: Gains = new Map();
    const news = draft.related ? { ...draft, related: newNames(draft.related, connected(id)) } : draft;
    const joinedCard = join(draftOf(before?.next ?? found[0]), news, FILE_JOIN, gains);
    if (!gains.size) { plan.same++; continue; }
    // Over a limit: kept as a card of its own rather than cut.
    if (!fits(joinedCard)) { plan.add.push(draft); continue; }
    const next: Filled = { ...joinedCard, id, createdAt, updatedAt };
    if (!before) { filled.set(id, { next, gains }); continue; }
    plan.joined++;
    before.next = next;
    for (const [key, n] of gains) before.gains.set(key, (before.gains.get(key) ?? 0) + n);
  }
  plan.fill = [...filled].map(([id, { next, gains }]) => ({ id, name: next.name, next, gains: gainWords(gains) }));
  return plan;
}
