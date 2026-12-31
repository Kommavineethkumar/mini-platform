// Reveal together (Labs): what happens around a writing round (round.ts) so that private drafting ends in one shared moment.
//
// The Writing round already keeps other people's cards face down until it ends. This adds the parts that make it a group
// moment rather than a timer running out:
// - while the round is on, everyone can see who is writing and in which lane, and who is done, but never a word: each
//   window shares only "writing in this lane" or "done" for this round, through the live session's presence;
// - anyone can say "I'm done", and when everyone here is done the round ends itself, so nobody waits out the clock;
// - every ending, by the clock, by "Finish now" or by everyone being done, ends on the same three-second count, "3, 2, 1",
//   seen by everyone at once because it counts to the round's stored end rather than to a message;
// - once the cards have turned over, cards from different people that say the same thing light up together for a few
//   seconds, with one line saying so ("Asha and Ben both wrote about onboarding"): the point of writing apart is that
//   agreement found this way is real, so it is worth showing.
// Nothing here writes to the room except the round's own end (through round.ts's shape); the rest is presence and display.
import { ALIKE, likeness, themeName, wordsOf } from "./helper";
import type { Entry, Item, Person } from "./model";
import { writtenAt } from "./roomTime";
import type { Round } from "./round";

/** Creative's own Labs switch, in its manifest (default off). It adds to the Writing round, which must be on too. */
export const REVEAL_SETTING = "labsReveal";
export function revealLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[REVEAL_SETTING] === true;
}

/** The presence key this lab shares under (see liveExtra.ts). */
export const DRAFT_KEY = "creative.draft";
/** How long the shared count before the cards turn over lasts. */
export const COUNT_MS = 3000;
/** How long the cards that say the same thing stay lit after the reveal. */
export const ECHO_MS = 9000;
/** How long after the last keystroke someone still counts as writing, when their field still holds words. */
export const WRITING_MS = 6000;

/** What one window shares while a round is on: the round it is for (its start), the lane being written in, if any, and
 *  whether this person is done. */
export interface Draft { r: number; lane: string | null; done: boolean }

const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** A shared draft state, read strictly: anything else is ignored. Lane ids are short words; a long one is not ours. */
export function draftOf(extra: unknown): Draft | null {
  if (typeof extra !== "object" || extra === null) return null;
  const d = (extra as Record<string, unknown>)[DRAFT_KEY];
  if (typeof d !== "object" || d === null) return null;
  const { r, lane, done } = d as Record<string, unknown>;
  if (!isTime(r) || typeof done !== "boolean") return null;
  if (lane !== null && (typeof lane !== "string" || lane.length === 0 || lane.length > 40)) return null;
  return { r, lane, done };
}

/** One person here as the round sees them. */
export type DraftState = "writing" | "done" | "quiet";
export interface DraftPerson { id: string; name: string; hue: number | null; state: DraftState; lane: string | null; me: boolean }

/** Someone in the live session, with what they share. */
export interface Present { id: string; name: string; hue?: number; live?: unknown }

/**
 * Everyone here and where they are in this round, me first, then the others in the order given. A person with several
 * windows is one person: writing anywhere wins over done, done over quiet. A shared state for another round counts as
 * quiet.
 */
export function draftPeople(present: readonly Present[], me: Person, mine: Draft | null, round: Round): DraftPerson[] {
  const rank: Record<DraftState, number> = { quiet: 0, done: 1, writing: 2 };
  const out = new Map<string, DraftPerson>();
  const put = (p: DraftPerson) => {
    const was = out.get(p.id);
    if (!was || rank[p.state] > rank[was.state]) out.set(p.id, was ? { ...p, me: was.me, hue: was.hue } : p);
  };
  const stateOf = (d: Draft | null): { state: DraftState; lane: string | null } => {
    if (!d || d.r !== round.starts) return { state: "quiet", lane: null };
    if (d.lane !== null) return { state: "writing", lane: d.lane };
    return { state: d.done ? "done" : "quiet", lane: null };
  };
  put({ id: me.id, name: me.name, hue: null, me: true, ...stateOf(mine) });
  for (const p of present) {
    if (!p.id) continue;
    const s = p.id === me.id ? stateOf(mine) : stateOf(draftOf(p.live));
    put({ id: p.id, name: p.name, hue: p.id === me.id ? null : p.hue ?? null, me: p.id === me.id, ...s });
  }
  return [...out.values()];
}

/** How many other people are writing in each lane right now. */
export function writingByLane(people: readonly DraftPerson[]): Map<string, number> {
  const by = new Map<string, number>();
  for (const p of people) if (!p.me && p.state === "writing" && p.lane) by.set(p.lane, (by.get(p.lane) ?? 0) + 1);
  return by;
}

/** Everyone here is done: at least two people, and every one of them done. */
export const allDone = (people: readonly DraftPerson[]): boolean => people.length >= 2 && people.every((p) => p.state === "done");

/**
 * Which window ends the round when everyone is done, so only one writes it: the `host` of the session that is on or, without one, the
 * person who started the round, if they are here, otherwise whoever here sorts first. Everyone works this out the same way.
 */
export function finisherOf(people: readonly DraftPerson[], round: Round, host?: string): string | null {
  for (const id of [host, round.by.id]) if (id !== undefined && people.some((p) => p.id === id)) return id;
  return [...people].map((p) => p.id).sort()[0] ?? null;
}

/**
 * The round ending on the shared count: its end moved to `COUNT_MS` from now, or left as it is when it is already that
 * close. Never earlier than just after it started.
 */
export function endSoon(r: Round, by: Person, now: number): Round {
  const ends = Math.max(r.starts + 1, Math.min(r.ends, now + COUNT_MS));
  return { t: "round", starts: r.starts, ends, by, at: now };
}

/** The count's number at `now`: 3, 2 or 1 during the last three seconds of a round that is on, otherwise null. */
export function countAt(r: Round | null, now: number): number | null {
  if (!r || now < r.starts || now >= r.ends) return null;
  const left = r.ends - now;
  if (left > COUNT_MS) return null;
  return Math.max(1, Math.ceil(left / 1000));
}

// ---------------------------------------------------------------- cards that say the same thing

/** A set of cards written apart that say the same thing: their ids, who wrote them (named writers only) and the theme. */
export interface Echo { cards: string[]; names: string[]; people: number; theme: string }

/**
 * Cards written in the round, by at least two different people, that look alike (helper.ts's likeness, across lanes).
 * One person's cards alone never make an echo, though a second card of theirs joins one that others share. Biggest first, at most `max`. A card with no writer (an anonymous card)
 * counts as its own person and is never named; a card an app wrote is nobody's idea and is left out.
 */
export function echoesOf(entries: Iterable<Entry<Item>>, r: Round, max = 3): Echo[] {
  const cards: { id: string; who: string; name: string; words: Map<string, string>; at: number }[] = [];
  for (const e of entries) {
    const v = e.value;
    if (v.t !== "card") continue;
    const at = writtenAt(v.at, e.at);
    if (at < r.starts || at >= r.ends) continue;
    // A person's card, or one written with names off (an anonymous card is a person's too); never a card an app wrote.
    if (v.by === undefined && (v as { anon?: unknown }).anon !== true) continue;
    const words = wordsOf(v.text);
    if (words.size === 0) continue;
    cards.push({ id: e.id, who: v.by?.id ?? `anon:${e.id}`, name: v.by?.name ?? "", words, at });
  }
  cards.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const parent = cards.map((_, i) => i);
  const find = (i: number): number => { let at = i; while (parent[at] !== at) at = parent[at] ?? at; return at; };
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const a = cards[i], b = cards[j];
      if (!a || !b) continue;
      if (likeness(a.words, b.words) >= ALIKE) { const x = find(i), y = find(j); if (x !== y) parent[Math.max(x, y)] = Math.min(x, y); }
    }
  }
  const sets = new Map<number, number[]>();
  cards.forEach((_, i) => { const k = find(i); const s = sets.get(k); if (s) s.push(i); else sets.set(k, [i]); });
  const out: Echo[] = [];
  for (const idx of sets.values()) {
    const members = idx.flatMap((i) => cards[i] ?? []);
    const people = new Set(members.map((m) => m.who));
    if (people.size < 2) continue;
    const names: string[] = [];
    for (const m of members) if (m.name && !names.includes(m.name)) names.push(m.name);
    out.push({ cards: members.map((m) => m.id), names, people: people.size, theme: themeName(members.map((m) => m.words), members[0]?.words.values().next().value ?? "") });
  }
  return out.sort((a, b) => b.people - a.people || b.cards.length - a.cards.length).slice(0, max);
}

const listed = (parts: readonly string[]) => (parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);

/** One echo in words: "Asha and Ben both wrote about onboarding", "3 people wrote about pricing". Anonymous cards and
 *  groups too big to name are counted, never named. */
export function echoText(e: Echo, me?: string): string {
  const about = e.theme.toLocaleLowerCase();
  const names = e.names.map((n) => (n === me ? "you" : n));
  if (e.people === 2 && names.length === 2) return `${capital(names[0] ?? "")} and ${names[1]} both wrote about ${about}`;
  if (names.length === e.people && e.people <= 3) return `${capital(listed(names))} all wrote about ${about}`;
  return `${e.people} people wrote about ${about}`;
}
const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** What the session hears once the echoes show. */
export function echoesSaid(echoes: readonly Echo[]): string {
  if (echoes.length === 0) return "";
  const first = echoes[0];
  if (echoes.length === 1 && first) return `Written apart, the same idea came up: ${echoText(first)}.`;
  return `Written apart, ${echoes.length} ideas came up more than once: ${listed(echoes.map((e) => e.theme.toLocaleLowerCase()))}.`;
}

/** The strip's summary while the round is on: "2 writing · 1 done", "Everyone is done". */
export function stripText(people: readonly DraftPerson[]): string {
  if (allDone(people)) return "Everyone is done";
  const writing = people.filter((p) => p.state === "writing").length;
  const done = people.filter((p) => p.state === "done").length;
  const parts: string[] = [];
  if (writing > 0) parts.push(`${writing} writing`);
  if (done > 0) parts.push(`${done} of ${people.length} done`);
  return parts.length ? parts.join(" · ") : "Nobody is writing yet";
}

/** One person's state in words, for their face's label. */
export function personText(p: DraftPerson): string {
  const who = p.me ? "You" : p.name || "Someone";
  if (p.state === "writing") return `${who}: writing`;
  if (p.state === "done") return `${who}: done`;
  return `${who}: not writing right now`;
}

/** A lane's ghost, in words: "Someone is writing here", "2 people are writing here". */
export const ghostText = (n: number): string => (n === 1 ? "Someone is writing here" : `${n} people are writing here`);
