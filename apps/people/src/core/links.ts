// People who belong together: what the one is to the other, said from both sides, and what connecting, merging or reading a file
// changes. Pure. A connection is one record (`Link`) for both pages, so the two sides cannot come to say different things.
// Nothing is guessed: a connection is only ever what the person chose, typed, or has in a file they brought in.
import { LIMITS, type Contact, type Link, type Related } from "../types";
import { oneLine } from "./clean";
import { compareNames, fold, nameKey, nameWords, pairKey } from "./keys";

/** What the picker offers, in the order it shows. */
export const WORDS: readonly string[] = ["partner", "parent", "child", "sister or brother", "friend", "colleague", "manager", "assistant", "neighbour"];

/** The same connection from the other page. "Them" is whose page it is: on a manager's page, "Asha, reports to them". */
const TURNED = new Map([
  ["partner", "partner"], ["parent", "child"], ["child", "parent"], ["sister or brother", "sister or brother"], ["friend", "friend"], ["colleague", "colleague"], ["neighbour", "neighbour"],
  ["manager", "reports to them"], ["reports to them", "manager"], ["assistant", "assisted by them"], ["assisted by them", "assistant"],
]);

/** The word turned round. A word of the person's own says nothing about the other side, so there is none. */
export const turned = (word: string | undefined): string | undefined => (word === undefined ? undefined : TURNED.get(word));

/** Checks and tidies what the person typed. Empty is no word: they are only connected. Throws a sentence for the person. */
export function cleanWord(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error("What they are to each other is not text.");
  const word = oneLine(v);
  if (word.length > LIMITS.tag) throw new Error(`What they are to each other is too long. Keep it to ${LIMITS.tag} characters.`);
  const known = fold(word);
  return TURNED.has(known) ? known : word || undefined;
}

export function cleanName(v: unknown): string {
  const name = typeof v === "string" ? oneLine(v) : "";
  if (!name) throw new Error("Type a name first.");
  if (name.length > LIMITS.name) throw new Error(`The name is too long. Keep it to ${LIMITS.name} characters.`);
  return name;
}

// ---------------------------------------------------------------- what files say

/** Formal words of contact files that mean one of ours. "Mother" or "husband" is the person's own word and stays. */
const FILE_WORDS = new Map([
  ["spouse", "partner"], ["domestic partner", "partner"], ["sibling", "sister or brother"], ["co worker", "colleague"], ["coworker", "colleague"], ["neighbor", "neighbour"],
  ["emergency", "emergency contact"], ["contact", ""], ["other", ""], ["custom", ""], ["pref", ""],
  // Google writes these with a capital and Apple without.
  ...["mother", "father", "sister", "brother", "son", "daughter", "husband", "wife", "relative"].map((w): [string, string] => [w, w]),
]);
export function fileWord(text: string): string {
  const word = oneLine(text).replace(/^\*\s*/, ""), key = fold(word).replace(/[-_\s]+/g, " ");
  return FILE_WORDS.get(key) ?? (TURNED.has(key) ? key : word);
}

/** What two names are compared by. */
const keyOf = (name: string): string => nameKey(name) || fold(name);

/** Adds one name to those a card gives. False when it says nothing new. */
export function addRelated(list: Related[], { name, word }: Related): boolean {
  const same = list.find((r) => keyOf(r.name) === keyOf(name));
  if (!same) { list.push(word ? { name, word } : { name }); return true; }
  if (!same.word && word) same.word = word;
  return false;
}

/** The names on a card of an import, checked again before they are kept. */
export function cleanRelated(v: unknown): Related[] {
  const out: Related[] = [];
  if (!Array.isArray(v)) return out;
  for (const row of v.slice(0, LIMITS.linked * 10) as { name?: unknown; word?: unknown }[]) {
    const word = cleanWord(row?.word);
    addRelated(out, { name: cleanName(row?.name), ...(word ? { word } : {}) });
  }
  return out;
}

/** Leaves out the names a person is connected to already. */
export function newNames(list: readonly Related[], known: readonly string[]): Related[] {
  const have = new Set(known.map(keyOf));
  return list.filter((r) => !have.has(keyOf(r.name)));
}

/**
 * Finds the one card with exactly this name, for the person `self` is connected to. None when two people have it, and none for
 * a single word ("Mira") that is also part of someone else's name: then it stays a name.
 */
export function whoIsNamed(people: Iterable<Pick<Contact, "id" | "name">>): (name: string, self: string) => string | undefined {
  const whole = new Map<string, string[]>(), words = new Map<string, Set<string>>();
  for (const { id, name } of people) {
    const key = nameKey(name);
    if (!key) continue;
    const had = whole.get(key);
    if (had) had.push(id); else whole.set(key, [id]);
    for (const w of nameWords(name)) { const on = words.get(w); if (on) on.add(id); else words.set(w, new Set([id])); }
  }
  return (name, self) => {
    const key = nameKey(name);
    const [one, more] = (whole.get(key) ?? []).filter((id) => id !== self);
    if (!one || more) return undefined;
    return key.includes(" ") || ![...(words.get(key) ?? [])].some((id) => id !== self && id !== one) ? one : undefined;
  };
}

// ---------------------------------------------------------------- one person's connections

const LINK_ID = /^(c_[a-z0-9]{16})\|([cn]_[a-z0-9]{16})$/;
export const isLinkId = (v: unknown): v is string => typeof v === "string" && LINK_ID.test(v);
/** Whose connection this is, from its id alone. Someone who is only a name has no id. */
export const endsOf = (id: string): string[] => id.split("|").filter((end) => end.startsWith("c_"));

/** What the other one is to `id`, as their page says it. */
const wordOn = (link: Link, id: string): string | undefined => (link.of === id ? link.word : turned(link.word));

/** Someone on a person's page. Without `id` they are only a name. `word` is what they are to that person, if it is said. */
export interface Connection { link: Link; id?: string; name: string; word?: string }

/** Every link by the people it is on. */
export function byPerson(links: Iterable<Link>): Map<string, Link[]> {
  const out = new Map<string, Link[]>();
  for (const link of links) for (const id of endsOf(link.id)) { const had = out.get(id); if (had) had.push(link); else out.set(id, [link]); }
  return out;
}

/** The order of the picker; then the person's own words, then those who are only connected. */
const rank = (word: string | undefined): number => {
  if (!word) return WORDS.length + 1;
  const at = WORDS.includes(word) ? word : turned(word);
  return at ? WORDS.indexOf(at) : WORDS.length;
};

/** Who `id` is connected to, closest first. A card that is not here (removed a moment ago) is passed over. */
export function connectionsOf(id: string, links: readonly Link[], nameOf: (id: string) => string | undefined): Connection[] {
  return links.flatMap((link): Connection[] => {
    const other = link.of === id ? link.to : link.of;
    const name = other === undefined ? link.name : nameOf(other);
    const word = wordOn(link, id);
    return name === undefined ? [] : [{ link, ...(other === undefined ? {} : { id: other }), name, ...(word ? { word } : {}) }];
  }).sort((a, b) => rank(a.word) - rank(b.word) || compareNames(a.name, b.name));
}

// ---------------------------------------------------------------- what a change does to the links

/** One link in a change: what it was and what it becomes; null is "not there". */
export interface LinkStep { id: string; before: Link | null; next: Link | null }
/** `to`, or someone who is only a `name`, is `word` to `of`. */
export interface Wanted { of: string; to?: string; name?: string; word?: string }
export interface LinkHow {
  at: number;
  /** The name on a card, so that a written name gives way to the card it names. */
  nameOf: (id: string) => string | undefined;
  freshId: () => string;
  /** From a file or a merge: what the person has already stays, and only gains a word it lacked. */
  fill?: boolean;
}

/** The links while a change is worked out, by id and by person. */
class Desk {
  readonly now = new Map<string, Link>();
  private was = new Map<string, Link>();
  private on = new Map<string, Set<string>>();
  constructor(links: Iterable<Link>) { for (const link of links) { this.was.set(link.id, link); this.set(link); } }
  set(link: Link): void {
    this.now.set(link.id, link);
    for (const id of endsOf(link.id)) { const had = this.on.get(id); if (had) had.add(link.id); else this.on.set(id, new Set([link.id])); }
  }
  drop(id: string): void { this.now.delete(id); for (const end of endsOf(id)) this.on.get(end)?.delete(id); }
  /** It was there before this change. */
  old(id: string): boolean { return this.was.has(id); }
  of(id: string): Link[] { return [...(this.on.get(id) ?? [])].flatMap((k) => this.now.get(k) ?? []); }
  /** The written name `name` on a person's page. */
  written(id: string, name: string | undefined): Link | undefined {
    const key = keyOf(name ?? "");
    return key ? this.of(id).find((l) => l.name !== undefined && keyOf(l.name) === key) : undefined;
  }
  steps(): LinkStep[] {
    return [...new Set([...this.was.keys(), ...this.now.keys()])].map((id) => ({ id, before: this.was.get(id) ?? null, next: this.now.get(id) ?? null })).filter((s) => s.before !== s.next);
  }
}

function want(desk: Desk, w: Wanted, how: LinkHow): void {
  let { word } = w;
  const stamp = (there?: Link) => Math.max(how.at, (there?.updatedAt ?? 0) + 1);
  if (w.to === undefined) {
    const name = w.name ?? "";
    if (how.fill && desk.of(w.of).some((l) => l.to !== undefined && keyOf(how.nameOf(l.of === w.of ? l.to : l.of) ?? "") === keyOf(name))) return;
    const there = desk.written(w.of, name);
    if (there && (there.word === word || (how.fill && (there.word || !word)))) return;
    const id = there?.id ?? `${w.of}|n_${how.freshId().slice(2)}`;
    desk.set({ id, of: w.of, name: there?.name ?? name, ...(word ? { word } : {}), updatedAt: stamp(there) });
    return;
  }
  if (w.to === w.of) return;
  // The card takes the place of its written name, on either page, and what was said beside it.
  for (const [page, other] of [[w.of, w.to], [w.to, w.of]] as const) {
    const written = desk.written(page, how.nameOf(other));
    if (!written) continue;
    word ??= page === w.of ? written.word : turned(written.word);
    desk.drop(written.id);
  }
  const id = pairKey(w.of, w.to);
  const there = desk.now.get(id);
  if (there) {
    if (wordOn(there, w.of) === word) return;
    // A file that has it from both cards: the word that says something on both pages wins.
    if (how.fill && (!word || (there.word && (desk.old(id) || turned(there.word) || !turned(word))))) return;
  }
  desk.set({ id, of: w.of, to: w.to, ...(word ? { word } : {}), updatedAt: stamp(there) });
}

/** What connecting these people changes. `links` holds at least every link of everyone in `wanted`. */
export function connect(links: Iterable<Link>, wanted: readonly Wanted[], how: LinkHow): LinkStep[] {
  const desk = new Desk(links);
  for (const w of wanted) want(desk, w, how);
  return desk.steps();
}

/** Two cards become one: the links of `drop` go to `keep`, which keeps what it says where both have the same person. */
export function moveLinks(links: Iterable<Link>, drop: string, keep: string, how: LinkHow): LinkStep[] {
  const desk = new Desk(links);
  const moved = desk.of(drop);
  for (const link of moved) desk.drop(link.id);
  const swap = (id: string | undefined) => (id === drop ? keep : id);
  for (const { of, to, name, word } of moved) want(desk, { of: swap(of) ?? keep, to: swap(to), name, word }, { ...how, fill: true });
  return desk.steps();
}
