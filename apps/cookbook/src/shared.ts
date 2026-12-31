// The shopping list of the team workspace or project in front: the rules, without a page or a room.
//
// The room "shopping" holds small entries, so that people shopping at the same time do not write over each other:
//   l:<line>   one thing to buy, with the parts it is made of; fields merge
//   g:<line>   "I got it"
//   w:<line>   "I'll get it", while it is still to buy: only ever said for oneself, and whoever says it last gets it
//   p:<thing>  where a thing is bought and what it cost (costs.ts), kept when its line goes
//   b:<thing>  something people wrote on the list themselves and bought, offered again (buyAgain.ts)
// Ticking never touches the thing itself, so it cannot fail because someone corrected the amount in the same moment, and who got
// it is the `by` the Portal recorded. Everything else is worked out by the same rules as a person's own list (shopping.ts):
// a change is made on a `Shopping` read from the room, and what differs afterwards is what is written.
import { type Bought, type BoughtValue, boughtKey, isBought, isBoughtKey } from "./buyAgain";
import { isKnown, type Known, readKnown } from "./costs";
import { groupsOf, isLeft, type ItemOut, type Line, linesOf, listText, type Part, readShopping, type Shopping, THING_MAX } from "./shopping";
import type { ListOut } from "./worker";

export const ROOM = "shopping";
/** With a "got it" and an "I'll get it" each, and all that is remembered, this stays well under the 2,000 entries a room holds. */
export const SHARED_MAX = 300;
export const PARTS_MAX = 40;
const TEXT_MAX = 500, NAME_MAX = 200;

export interface Person { id: string; name: string }
export type LineValue = Pick<Line, "name" | "group" | "parts" | "at">;
/** `name` is empty when a tick was put back by Undo: whoever pressed that did not get it. */
export interface GotValue { name: string }
export type GetsValue = GotValue;
export type SharedValue = LineValue | GotValue | GetsValue | BoughtValue | Known;
export interface SharedEntry { id: string; value: SharedValue; by: string; at: number }
export type SharedOp = { op: "set"; id: string; value: SharedValue; base?: SharedValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

export const lineKey = (line: string): string => `l:${line}`;
export const gotKey = (line: string): string => `g:${line}`;
export const getsKey = (line: string): string => `w:${line}`;

/** The same thing has the same id on everyone's device. */
export const knownKey = (name: string): string => boughtKey(name).replace(/^b/, "p");
const isKnownKey = (id: string): boolean => /^p:[a-z0-9]{1,20}$/.test(id);

type Kind = "l" | "g" | "w";
const KEY = /^([lgw]):([A-Za-z0-9_-]{1,60})$/;
export function keyOf(id: string): { kind: Kind; line: string } | null {
  const m = KEY.exec(id);
  return m ? { kind: m[1] as Kind, line: m[2] as string } : null;
}

// Control characters, and those that turn the text after them about.
const STEER = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
export const cleanName = (name: string): string => name.replace(STEER, " ").replace(/\s+/g, " ").trim() || "Someone";
export const myName = (name: string): string => name.slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, "");

/** One line as it was written by anyone, or nothing when it is not one of ours. */
const readLine = (id: string, value: unknown): Line | undefined => (typeof value === "object" && value !== null ? readShopping({ lines: [{ ...value, id, ticked: undefined }] }).lines[id] : undefined);

/** For the room: why a value is not one of ours, or null. */
export function entryProblem(id: string, value: unknown): string | null {
  if (isBoughtKey(id)) return isBought(value) ? null : "bought";
  if (isKnownKey(id)) return isKnown(value) ? null : "known";
  const key = keyOf(id);
  if (!key) return "id";
  if (key.kind !== "l") { const name = (value as GotValue | null)?.name; return typeof name === "string" && name.length <= NAME_MAX ? null : "name"; }
  const l = readLine(key.line, value), parts = (value as LineValue | null)?.parts;
  if (!l || l.name.length > THING_MAX) return "name";
  return Array.isArray(parts) && parts.length > 0 && parts.length <= PARTS_MAX && l.parts.length === parts.length && l.parts.every((p) => p.text.length <= TEXT_MAX && (p.free ?? "").length <= TEXT_MAX && (p.dish ?? "").length <= TEXT_MAX && (p.who?.name ?? "").length <= NAME_MAX) ? null : "parts";
}

export interface SharedList { shopping: Shopping; /** Who got a thing, by its line. */ got: Record<string, Person>; /** Who said they would, of what is still to buy. */ gets: Record<string, Person> }

export function readShared(entries: readonly SharedEntry[]): SharedList {
  const shopping: Shopping = { lines: {}, meals: {}, groups: {}, known: readKnown(entries.filter((e) => isKnownKey(e.id)).sort((a, b) => a.at - b.at).map((e) => e.value)) }, got: SharedList["got"] = {}, gets: SharedList["gets"] = {}, ticks = new Map<string, SharedEntry>(), claims = new Map<string, SharedEntry>();
  for (const e of entries) {
    const key = keyOf(e.id);
    if (key?.kind === "g") ticks.set(key.line, e);
    if (key?.kind === "w") claims.set(key.line, e);
    const line = key?.kind === "l" ? readLine(key.line, e.value) : undefined;
    if (line) shopping.lines[line.id] = line;
  }
  for (const l of linesOf(shopping)) {
    const e = ticks.get(l.id), name = (e?.value as GotValue | undefined)?.name;
    if (!e) {
      const w = claims.get(l.id), who = (w?.value as GetsValue | undefined)?.name;
      if (w && who) gets[l.id] = { id: w.by, name: cleanName(who) };
      continue;
    }
    shopping.lines[l.id] = { ...l, ticked: e.at };
    if (name) got[l.id] = { id: e.by, name: cleanName(name) };
  }
  return { shopping, got, gets };
}

export const readBought = (entries: readonly SharedEntry[]): Bought[] => entries.flatMap((e) => (isBoughtKey(e.id) && isBought(e.value) ? [{ ...e.value, id: e.id }] : []));

export const YOU_GOT = "You got it";
/** The list as the page draws it, with who got what. */
export function sharedOut({ shopping, got, gets }: SharedList, me: string, today: string): ListOut {
  // "added by you" is only true of one's own.
  const said: Shopping = { ...shopping, lines: Object.fromEntries(linesOf(shopping).map((l) => [l.id, { ...l, parts: l.parts.map((p) => (p.who ? { ...p, who: p.who.id === me ? { id: me, name: "you" } : { id: p.who.id, name: cleanName(p.who.name) } } : p)) }])) };
  const groups = groupsOf(said, today).map((g) => ({ ...g, items: g.items.map((i): ItemOut => { const who = got[i.id], will = gets[i.id]; return who ? { ...i, got: who.id === me ? YOU_GOT : `${who.name} got it` } : will ? { ...i, gets: will.id === me ? "You get it" : `${will.name} gets it`, mine: will.id === me } : i; }) }));
  const all = linesOf(shopping), left = all.filter(isLeft).length;
  return { groups, left, ticked: all.length - left, text: listText(groups) };
}

/** "You get 3 of them", or nothing when it is none. */
export const youGet = (yours: number, left: number): string => (!yours ? "" : yours < left ? `You get ${yours} of them` : left === 1 ? "You get it" : "You get all of them");

/** Whether two values say the same. The order of the fields says nothing: the Portal gives them back in its own. */
export function same(a: unknown, b: unknown): boolean {
  const said = (x: unknown): string | undefined => JSON.stringify(x, (_, v: unknown) => (typeof v === "object" && v && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v));
  return said(a) === said(b);
}
export const lineValue = ({ name, group, parts, at }: Line): LineValue => ({ name, group, parts, at });

/** What to write so that `was` becomes `now`. `me`: the name on a tick that is new, or "" when Undo puts one back. */
export function opsBetween(was: Shopping, now: Shopping, me: string): SharedOp[] {
  const said = [...new Set([...Object.keys(was.known), ...Object.keys(now.known)])].flatMap((key): SharedOp[] => {
    const a = was.known[key], b = now.known[key];
    return same(a, b) ? [] : b ? [{ op: "set", id: knownKey(b.name), value: b, ...(a ? { base: a } : {}) }] : a ? [{ op: "del", id: knownKey(a.name) }] : [];
  });
  return [...said, ...[...new Set([...Object.keys(was.lines), ...Object.keys(now.lines)])].flatMap((id): SharedOp[] => {
    const a = was.lines[id], b = now.lines[id];
    if (!b) return a ? [{ op: "del", id: lineKey(id) }, ...(isLeft(a) ? [] : [{ op: "del" as const, id: gotKey(id) }])] : [];
    const base = a && lineValue(a), value = lineValue(b), wasLeft = !a || isLeft(a);
    return [
      ...(base && same(base, value) ? [] : [{ op: "set" as const, id: lineKey(id), value, ...(base ? { base } : {}) }]),
      ...(wasLeft === isLeft(b) ? [] : isLeft(b) ? [{ op: "del" as const, id: gotKey(id) }] : [{ op: "set" as const, id: gotKey(id), value: { name: me } }]),
    ];
  })];
}

/** Puts back what a change replaced, and leaves alone what someone changed since: `kept` of the `all` it had changed. `theirs`: what someone
 *  else got or will get, so it stays for them when it is new. */
export function backTo(was: Shopping, made: Shopping, now: Shopping, theirs: ReadonlySet<string> = new Set()): Shopping & { kept: number; all: number } {
  const lines = { ...now.lines };
  let kept = 0, all = 0;
  for (const id of new Set([...Object.keys(was.lines), ...Object.keys(made.lines)])) {
    const before = was.lines[id], after = made.lines[id], cur = now.lines[id];
    if (same(before, after)) continue;
    all++;
    if (!same(after && lineValue(after), cur && lineValue(cur)) || (!before && theirs.has(id))) { if (!same(before && lineValue(before), cur && lineValue(cur))) kept++; continue; }
    // Someone ticked it, or took their tick back, since: that stays.
    if (before) lines[id] = after && cur && isLeft(after) !== isLeft(cur) ? { ...before, ticked: cur.ticked } : before; else delete lines[id];
  }
  const known = { ...now.known };
  for (const key of new Set([...Object.keys(was.known), ...Object.keys(made.known)])) {
    const before = was.known[key], after = made.known[key], cur = now.known[key];
    if (same(before, after)) continue;
    all++;
    if (!same(after, cur)) { if (!same(before, cur)) kept++; } else if (before) known[key] = before; else delete known[key];
  }
  return { ...now, lines, known, kept, all };
}

/** A part as others may see it: whose wish it was, and without the ids of this person's own dishes and dinners. */
export const signed = ({ src: _src, ...p }: Part, who: Person): Part => ({ ...p, who });
