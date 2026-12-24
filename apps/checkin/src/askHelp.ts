// "Ask a teammate about a blocker": whoever is blocked names the people who may know, and each of them answers with one press. Pure:
// useOpenBlockers.ts keeps the room, Needs.tsx is what the person asked sees, and BlockerList.tsx and AskFor.tsx are for whoever asks.
//
// Two kinds of entry in the room of open blockers (openBlockers.ts). "ask": one for each blocker and person asked, so asking twice is
// asking once, and it counts only when the Portal recorded it from whoever wrote the blocker. "answer": one for each blocker and
// person, "not me" or a few words, and it counts only from the person who was asked. "On it" is no kind of its own: it is the same
// offer to help that anybody can make there.
//
// An answer is to the ask as it stood, so asking the same person anew waits for a new one. That goes by the order in which the room
// took them. An ask is over when its blocker is cleared, when its writer's next check-in does not list it, or when they stop asking.
import { parseCheckin } from "./checkinBody";
import { markdown, type Update } from "./core";
import { shortText, wayKey, when, type Helper, type OpenBlocker, type RoomEntry } from "./openBlockers";
import { blockersOf, type Blocker } from "./replies";
import { listNames, written, type Person } from "./round";
import type { Member } from "./whosin";

/** The most characters in an answer. More than a few words is a reply. */
export const TEXT_MAX = 300;
const NAME_MAX = 80, WORDS_MAX = 400, ID_MAX = 200;

/** `to` is asked, and `on` is the check-in it was asked about. `toName`: what to call them when the project no longer knows them. */
export interface AskValue { kind: "ask"; who: string; words: string; name: string; to: string; toName: string; on: string }
/** `instead`: who may know better. */
export type AnswerValue = { kind: "answer"; who: string; words: string; name: string } & ({ say: "no"; instead?: Person } | { say: "words"; text: string });

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
export const askId = (key: string, to: string): string => `q:${key}~${to}`;
export const answerId = (key: string, by: string): string => `a:${key}~${by}`;

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function askProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object" || !text(v.who, ID_MAX) || !text(v.words, WORDS_MAX) || !text(v.name, NAME_MAX, 0)) return "not about a blocker";
  const key = wayKey(v.who, v.words);
  if (v.kind === "ask") return text(v.to, ID_MAX) && v.to !== v.who && text(v.toName, NAME_MAX, 0) && text(v.on, ID_MAX) && id === askId(key, v.to) ? null : "an ask needs whom it is for";
  if (v.kind !== "answer" || !id.startsWith(answerId(key, "")) || id === answerId(key, "")) return "not this blocker’s answer";
  if (v.say === "words") return text(v.text, TEXT_MAX) ? null : "an answer needs its words";
  const p = v.instead as Partial<Person> | null | undefined;
  return v.say === "no" && (p === undefined || (!!p && typeof p === "object" && text(p.id, ID_MAX) && text(p.name, NAME_MAX, 0))) ? null : "not an answer";
}

// ------------------------------------------------------------------ who was asked, and what they said

export interface Asked extends Person {
  mine: boolean; at: number;
  /** They said that they are on it. */
  helping: boolean;
  /** They said it is not them, or left a few words. */
  said?: { say: "no"; instead?: Person } | { say: "words"; text: string };
  /** The project's people are known and they are not among them. */
  left?: true;
}
export const waits = (a: Asked): boolean => !a.helping && !a.said;

/** Whom its writer asked about a blocker, in the order they were asked. `people`: who can add to the project, when that is known. */
export function askedOf(b: OpenBlocker, entries: readonly RoomEntry[], me: string, nameOf: (id: string) => string | undefined, people?: readonly Person[] | null): Asked[] {
  const byId = new Map(entries.map(e => [e.id, e])), helping = new Set(b.helpers.map(h => h.id));
  return entries.flatMap((e): (Asked & { seq: number })[] => {
    const v = e.value;
    if (v.kind !== "ask" || e.id !== askId(b.key, v.to) || e.by !== b.who || when(e) < b.from) return [];
    const answer = byId.get(answerId(b.key, v.to)), a = answer?.value;
    const said = answer && a?.kind === "answer" && answer.by === v.to && answer.seq > e.seq ? a : undefined;
    return [{
      id: v.to, name: nameOf(v.to) || v.toName || "Someone", mine: v.to === me, at: e.at, seq: e.seq, helping: helping.has(v.to),
      ...(said?.say === "words" ? { said: { say: "words" as const, text: said.text } } : said ? { said: { say: "no" as const, ...(said.instead ? { instead: { id: said.instead.id, name: nameOf(said.instead.id) || said.instead.name || "Someone" } } : {}) } } : {}),
      ...(people && !people.some(p => p.id === v.to) ? { left: true as const } : {}),
    }];
  }).sort((x, y) => x.seq - y.seq).map(({ seq: _, ...a }) => a);
}

/** A blocker I was asked about. `others`: who else was. */
export interface Need { b: OpenBlocker; at: number; others: Asked[] }
/** What waits for my answer, the first asked first. */
export const needsOf = (open: readonly OpenBlocker[], asked: (b: OpenBlocker) => Asked[]): Need[] => open.flatMap((b): Need[] => {
  const all = asked(b), mine = all.find(a => a.mine);
  return mine && waits(mine) ? [{ b, at: mine.at, others: all.filter(a => !a.mine) }] : [];
}).sort((x, y) => x.at - y.at);

/** My asks whose blocker my latest check-in does not list any more. One about a check-in that is not loaded here is left alone: this page may be behind. */
export function overAsks(entries: readonly RoomEntry[], feed: readonly Update[], me: string): { id: string; seq: number }[] {
  const latest = written(feed, -Infinity).filter(u => u.who === me && parseCheckin(u.body)).at(-1);
  if (!latest) return [];
  const listed = new Set(blockersOf(latest).map(b => b.words)), known = new Set(feed.map(u => u.id));
  return entries.flatMap(e => e.value.kind === "ask" && e.by === me && !e.pending && !listed.has(e.value.words) && known.has(e.value.on) ? [{ id: e.id, seq: e.seq }] : []);
}

// ------------------------------------------------------------------ in words

const sayNames = (list: readonly Asked[]): string => listNames([...list.filter(a => a.mine).map(() => "you"), ...list.filter(a => !a.mine).map(a => a.name)]);
/** "Asked Ben and Cara, no answer yet", or nothing when nobody is waited for. */
export function waitingWords(asked: readonly Asked[]): string {
  const list = asked.filter(a => waits(a) && !a.left);
  return list.length ? `Asked ${sayNames(list)}, no answer yet` : "";
}
/** One person's "not me", or that they are not here any more. */
export function turnedDown(a: Asked): string {
  if (a.said?.say === "no") {
    const to = a.said.instead?.name;
    return a.mine ? `You said it is not you${to ? `, and suggested ${to}` : ""}` : `${a.name} is not the right person${to ? ` and suggests ${to}` : ""}`;
  }
  return a.left && waits(a) ? `${a.name} can no longer answer here` : "";
}
/** What came of an ask, in one line, for the next check-in: "Ben is helping. Cara: “After lunch”. Asked Dev, no answer yet." */
export function outcome(helpers: string, asked: readonly Asked[]): string {
  const parts = [helpers, ...asked.map(a => a.said?.say === "words" ? `${a.mine ? "You" : a.name}: “${a.said.text}”` : turnedDown(a)), waitingWords(asked)];
  return parts.filter(Boolean).map(p => `${p}.`).join(" ");
}

// ------------------------------------------------------------------ whom to ask

/** Who can be asked: the project's people, or whoever checked in lately when they cannot be read. Those who took part lately come first. */
export function askable(people: readonly Member[] | null | undefined, feed: readonly Update[], me: string, now: number): Person[] | undefined {
  if (people === undefined) return undefined;
  const lately = new Map(written(feed, now - 14 * 86_400_000).map(u => [u.who, { id: u.who, name: u.author?.name.trim() || "Someone" }]));
  const first = (p: Person) => lately.has(p.id) ? 0 : 1;
  return (people ? people.map(({ id, name }) => ({ id, name })) : [...lately.values()]).filter(p => p.id !== me)
    .sort((a, b) => first(a) - first(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
/** Who is left to ask about one blocker. */
export const notAsked = (people: readonly Person[], asked: readonly Pick<Asked, "id">[], helpers: readonly Pick<Helper, "id">[]): Person[] => {
  const taken = new Set([...asked, ...helpers].map(p => p.id));
  return people.filter(p => !taken.has(p.id));
};
/** Names that show at once. With more, a name is typed to find it. */
export const SHOWN = 8;
/** The chips of a choice: those picked always, then those whose name has every word that was typed. */
export function shownPeople(people: readonly Person[], chosen: readonly string[], find: string): { list: Person[]; more: number } {
  const words = find.toLocaleLowerCase().split(/\s+/).filter(Boolean), has = new Set(chosen);
  const fits = people.filter(p => !has.has(p.id) && words.every(w => p.name.toLocaleLowerCase().includes(w)));
  return { list: [...people.filter(p => has.has(p.id)), ...fits.slice(0, SHOWN)], more: Math.max(0, fits.length - SHOWN) };
}

// ------------------------------------------------------------------ asking while the check-in is being written

/** Whom to ask about one line of the Blockers box once the check-in is posted. `words`: the line, as sameWords() reads it. */
export interface Asking { words: string; to: Person[] }
const ASKING_MAX = 20;

/** The blockers in the box, as the posted check-in will list them. */
export const typedBlockers = (blockers: string): Blocker[] => blockers.trim() ? blockersOf({ id: "", body: markdown({ done: "", next: "", blockers }) }) : [];
export const askingFor = (list: readonly Asking[] | undefined, words: string): Person[] => list?.find(a => a.words === words)?.to ?? [];
export const withAsking = (list: readonly Asking[] | undefined, words: string, to: Person[]): Asking[] =>
  [...(list ?? []).filter(a => a.words !== words), ...(to.length ? [{ words, to }] : [])].slice(-ASKING_MAX);

/** The same choice after the box was changed: a line that was reworded in its place keeps the people it had. */
export function followed(list: readonly Asking[] | undefined, before: string, after: string): Asking[] | undefined {
  if (!list?.length || before === after) return list as Asking[] | undefined;
  const was = typedBlockers(before).map(b => b.words), now = typedBlockers(after).map(b => b.words);
  const gone = was.filter(w => !now.includes(w)), come = now.filter(w => !was.includes(w));
  // Several lines at once that do not pair up are other lines, and nobody is asked about something they were not picked for.
  if (!come.length || (gone.length !== come.length && gone.length !== 1)) return list as Asking[];
  const to = new Map(gone.map((w, i) => [w, come[i]]));
  return list.map(a => ({ ...a, words: to.get(a.words) ?? a.words }));
}

/** A stored value as the choice of a kept draft. What is not one is left out. */
export const readAsking = (v: unknown): Asking[] => !Array.isArray(v) ? [] : v.slice(0, ASKING_MAX).flatMap((a: Partial<Record<keyof Asking, unknown>> | null): Asking[] => {
  const to = Array.isArray(a?.to) ? (a.to as (Partial<Person> | null)[]).flatMap(p => p && text(p.id, ID_MAX) && text(p.name, NAME_MAX, 0) ? [{ id: p.id, name: p.name }] : []) : [];
  return a && text(a.words, WORDS_MAX) && to.length ? [{ words: a.words, to }] : [];
});
export const quoted = (words: string): string => `“${shortText(words)}”`;
