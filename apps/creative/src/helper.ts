// Session helper (Labs): a helper the group can invite into a session, to ask things of or to let ride along. It groups
// cards that say much the same thing and names the theme, sums up where the session stands in a line, asks the questions
// that argue the other side of a card, and offers a prompt when the room goes quiet.
//
// The idea comes from the "Apps made together" prototype Vinny shared (references/live-building-design), whose builder has
// "a helper that adds blocks from a prompt" beside the people building, and whose timeline shows what it did next to what
// people did. Nothing is copied. What is Mini's own:
// - the helper lives in the session, not in anyone's account: it reads the same cards on every screen and works them out
//   on each device, with no model and no network, so the words on the board never leave the device for it, and what it
//   says is the same for everyone;
// - it is plainly a bot: its own mark (never a face or initials), the word "Bot" beside its name, and every note says who
//   asked for it. It never writes a card, a vote or a reaction; a person does that, by pressing one of its offers;
// - it asks rather than argues: "the other side" is a few honest questions a good facilitator would ask about the card
//   (a pre-mortem, who would not want it, what it would cost), never an opinion dressed up as one;
// - it is quiet unless asked: riding along, it speaks only when the room has gone quiet for a while, or once when a part
//   of the session ends (the writing round, the votes shown, the session over), and it keeps nothing face down or hidden
//   from anyone: no words while a writing round is on, no vote counts while votes are hidden.
// Everything here is pure; Helper.tsx draws it and writes what people choose.
import { HELPER_ID, NOTE_LIMITS, NOTE_PREFIX, type HelperIn, type HelperNote, type NoteGroup } from "./helperItems";
import { oneLine, wroteHere, type Board, type CardView, type Entry, type Item, type Kind, type Label } from "./model";

export * from "./helperItems";

/** Creative's own Labs switch, in its manifest (default off). */
export const HELPER_SETTING = "labsHelper";
/** The lab is on only when the setting is exactly `true`. */
export function helperLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[HELPER_SETTING] === true;
}

/** The helper's place in the session, read from its room: null when it has not been invited (or was sent away). */
export function helperOf(entries: Iterable<Entry<Item>>): HelperIn | null {
  for (const e of entries) if (e.id === HELPER_ID && e.value.t === "helper") return e.value;
  return null;
}

/** The helper's notes, newest first. */
export function notesOf(entries: Iterable<Entry<Item>>): Entry<HelperNote>[] {
  const out: Entry<HelperNote>[] = [];
  for (const e of entries) if (e.value.t === "helpnote" && e.id.startsWith(NOTE_PREFIX)) out.push(e as Entry<HelperNote>);
  return out.sort((a, b) => b.value.at - a.value.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/** What came of a prompt: the cards written after it, and by whom. */
export interface Since { n: number; names: string[] }

/** The cards written after `at`, and the people who wrote them (people only, in the order they first wrote). */
export function sinceOf(board: Board, at: number): Since {
  const names: string[] = [];
  const seen = new Set<string>();
  const cards = board.lanes.flatMap((l) => l.cards).filter((c) => c.card.at > at).sort((a, b) => a.card.at - b.card.at);
  for (const c of cards) {
    const by = wroteHere(c.card);
    if (by && !seen.has(by.id)) { seen.add(by.id); names.push(by.name); }
  }
  return { n: cards.length, names };
}

/** The line under a prompt once people write: "2 cards since, from Ben and Rico". Names stay out during a round. */
export function sinceText(s: Since, round: boolean): string {
  if (s.n === 0) return "";
  const cards = s.n === 1 ? "1 card since" : `${s.n} cards since`;
  if (round || s.names.length === 0) return cards;
  const shown = s.names.slice(0, 2);
  const more = s.names.length - shown.length;
  return `${cards}, from ${more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(" and ")}`;
}

/** The notes under the one on show, newest first: what "Earlier" opens. With nothing on show, every note is earlier. */
export function earlierOf<T extends { id: string }>(notes: readonly T[], shownId: string | null): T[] {
  return notes.filter((n) => n.id !== shownId);
}

/** The words on the "Earlier" button. */
export function earlierLabel(n: number): string {
  return n === 1 ? "1 earlier note" : `${n} earlier notes`;
}

/** The notes past the newest `keep`: the ones to clear away when a new one is written, so a session never fills up. */
export function oldNotes(notes: readonly Entry<HelperNote>[], keep = NOTE_LIMITS.notes - 1): string[] {
  return notes.slice(keep).map((n) => n.id);
}

// ---------------------------------------------------------------- cards that look alike

/** Small words that say nothing about what a card is about. English only; other languages still group on shared words. */
const STOP = new Set(("a an the and or but if then so of to in on at by for with from into onto about as is are was were be been being " +
  "it its this that these those there here we us our you your they them their i me my he she his her not no yes do does did " +
  "done can could should would will shall may might must have has had more most less least very really just also only than " +
  "too what which who whom when where why how all any each every some such other own same new make made get got use used " +
  "need needs want wants like let lets way ways thing things something better good great").split(" "));

/** A word cut back to its stem, roughly: "onboarding" and "onboard" meet, as do "emails" and "email". */
export function stem(word: string): string {
  let w = word;
  for (const end of ["ings", "ing", "ers", "er", "ies", "es", "ed", "ly", "s"]) {
    if (w.length - end.length >= 4 && w.endsWith(end)) { w = end === "ies" ? `${w.slice(0, -3)}y` : w.slice(0, -end.length); break; }
  }
  return w;
}

/** The words a card is about: its stems, each with the first way it was written (for a theme's name). */
export function wordsOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const plain = text.normalize("NFKD").replace(/\p{M}+/gu, "");
  for (const raw of plain.match(/[\p{L}\p{N}]+/gu) ?? []) {
    const low = raw.toLowerCase();
    if (low.length < 3 || STOP.has(low) || /^\d+$/.test(low)) continue;
    const s = stem(low);
    if (!out.has(s)) out.set(s, low);
  }
  return out;
}

/** How alike two cards' words are, from 0 to 1: the words they share over the words either has. */
export function likeness(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const k of a.keys()) if (b.has(k)) shared++;
  return shared / (a.size + b.size - shared);
}

/** How alike two cards must be to go together. Two short cards that share one real word reach it. */
export const ALIKE = 0.3;
const NO_WORDS: ReadonlyMap<string, string> = new Map();

const capital = (w: string) => w.charAt(0).toLocaleUpperCase() + w.slice(1);

/**
 * A theme's name, from the words its cards share most: one word, or two when two are shared as widely ("Email and
 * onboarding"). Falls back to the first card's words when they share none that count.
 */
export function themeName(cards: readonly ReadonlyMap<string, string>[], fallback: string): string {
  const count = new Map<string, { n: number; word: string; first: number }>();
  cards.forEach((words, i) => {
    for (const [s, w] of words) {
      const c = count.get(s);
      if (c) c.n++; else count.set(s, { n: 1, word: w, first: i * 100 + count.size });
    }
  });
  const ranked = [...count.values()].filter((c) => c.n >= 2).sort((a, b) => b.n - a.n || b.word.length - a.word.length || a.first - b.first);
  const top = ranked[0];
  if (!top) return oneLine(fallback, 24);
  const next = ranked[1];
  const name = next && next.n === top.n ? `${capital(top.word)} and ${next.word}` : capital(top.word);
  return name.length <= NOTE_LIMITS.name ? name : capital(top.word).slice(0, NOTE_LIMITS.name);
}

/**
 * Cards that look alike, lane by lane (a stack stays in its lane): each group has at least two cards and a name. A card
 * already under a stack counts as part of its top card, which stands for the stack. Biggest groups first, at most a few.
 */
export function groupsOf(board: Board, under: ReadonlyMap<string, string> = new Map(), max = NOTE_LIMITS.groups): NoteGroup[] {
  const out: (NoteGroup & { votes: number })[] = [];
  for (const l of board.lanes) {
    const tops = l.cards.filter((c) => !under.has(c.id));
    if (tops.length < 2) continue;
    const words = tops.map((c) => wordsOf(c.card.text));
    // Join every pair alike enough; a group is everything joined, so a chain of alike cards is one theme.
    const parent = tops.map((_, i) => i);
    const up = (i: number): number => parent[i] ?? i;
    const find = (i: number): number => { let at = i; while (up(at) !== at) { parent[at] = up(up(at)); at = up(at); } return at; };
    for (let i = 0; i < tops.length; i++) {
      for (let j = i + 1; j < tops.length; j++) {
        if (likeness(words[i] ?? NO_WORDS, words[j] ?? NO_WORDS) >= ALIKE) { const a = find(i), b = find(j); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); }
      }
    }
    const sets = new Map<number, number[]>();
    tops.forEach((_, i) => { const r = find(i); const s = sets.get(r); if (s) s.push(i); else sets.set(r, [i]); });
    for (const idx of sets.values()) {
      if (idx.length < 2) continue;
      // The card with the most votes leads (it is what the stack goes onto), then the earliest.
      const members = idx.flatMap((i) => tops[i] ?? []).sort((a, b) => b.votes - a.votes || a.card.at - b.card.at).slice(0, NOTE_LIMITS.cards);
      const name = themeName(idx.map((i) => words[i] ?? NO_WORDS), members[0]?.card.text ?? "");
      out.push({ name, lane: l.lane.id, cards: members.map((c) => c.id), votes: members.reduce((n, c) => n + c.votes, 0) });
    }
  }
  return out.sort((a, b) => b.cards.length - a.cards.length || b.votes - a.votes).slice(0, max).map(({ votes: _v, ...g }) => g);
}

// ---------------------------------------------------------------- what the helper says

const quote = (text: string, max = 60) => `“${oneLine(text, max)}”`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = (parts: string[]) => parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

/** A small, stable number from a string: the same text picks the same words on every screen. */
export function seed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** What a groups note says. */
export function groupsText(groups: readonly NoteGroup[], lanes: ReadonlyMap<string, string>): string {
  if (groups.length === 0) return "No cards look alike yet. Each one says something of its own.";
  const parts = groups.slice(0, 3).map((g) => `${g.name} (${g.cards.length})`);
  const more = groups.length > 3 ? `, and ${plural(groups.length - 3, "more")}` : "";
  const where = new Set(groups.map((g) => g.lane)).size === 1 ? ` in ${lanes.get(groups[0]?.lane ?? "") ?? "one lane"}` : "";
  return `${groups.length === 1 ? "One theme stands out" : `${groups.length} themes stand out`}${where}: ${listed(parts)}${more}.`;
}

/** What the session looks like to the helper when it sums up. Votes are counted only when they are not hidden. */
export interface SumInput {
  board: Board; kind: Kind; veiled: boolean; groups: readonly NoteGroup[];
  /** How the part that just ended is named, when a part's end brought the note ("The writing round is over."). */
  ended?: string;
}

/** Where the session stands, in a line or two: how many cards from how many people, where they are, what leads. */
export function sumText({ board, kind, veiled, groups, ended }: SumInput): string {
  const lead = ended ? `${ended} ` : "";
  if (board.cards === 0) return `${lead}No cards yet. ${board.lanes[0]?.lane.title ?? "The first lane"} is a good place to start.`;
  const all = board.lanes.flatMap((l) => l.cards);
  const people = new Set(all.map((c) => c.card.by?.id ?? `app:${c.card.fromApp?.app ?? ""}`)).size;
  // Names off (Labs, namesOff.ts): with any card written without a name, how many people wrote would help place it.
  const unnamed = all.some((c) => c.card.anon && !c.card.by);
  const parts = [unnamed ? plural(board.cards, "card") : `${plural(board.cards, "card")} from ${plural(people, "person", "people")}`];
  const busiest = [...board.lanes].sort((a, b) => b.cards.length - a.cards.length)[0];
  const empty = board.lanes.filter((l) => l.cards.length === 0).map((l) => l.lane.title);
  if (busiest && busiest.cards.length > 0 && board.lanes.length > 1) parts.push(`most in ${busiest.lane.title}`);
  let line = `${lead}${capital(parts.join(", "))}.`;
  const top = [...all].sort((a, b) => b.votes - a.votes || a.card.at - b.card.at)[0];
  if (!veiled && board.votes > 0 && top) {
    const tied = all.filter((c) => c.votes === top.votes).length;
    line += tied > 1 ? ` ${plural(tied, "card")} share the most votes (${top.votes}).` : ` Most votes: ${quote(top.card.text, 50)} (${top.votes}).`;
  }
  if (groups.length > 0) line += ` Themes: ${listed(groups.slice(0, 3).map((g) => g.name.toLocaleLowerCase()))}.`;
  if (empty.length > 0 && empty.length < board.lanes.length) line += ` Nothing in ${listed(empty)} yet.`;
  return oneLine(line, NOTE_LIMITS.text);
}

/** The questions that argue the other side of a card. Questions, not opinions: the room answers them. */
const OTHER: Readonly<Record<Label | "any", readonly ((t: string) => string)[]>> = {
  any: [
    (t) => `Imagine ${t} went ahead and did not work. What went wrong first?`,
    (t) => `Who would not want ${t}, and what would they say?`,
    (t) => `What would we have to stop doing to make room for ${t}?`,
    (t) => `What is the cheapest way to find out that ${t} is wrong?`,
    (t) => `If ${t} were off the table, what would we do instead?`,
    (t) => `What has to be true for ${t} to be worth it?`,
  ],
  idea: [(t) => `What is the smallest version of ${t}, and would anyone notice it?`],
  question: [(t) => `What answer to ${t} would surprise us most?`],
  risk: [(t) => `What if ${t} never happens? What would we have done for nothing?`],
  action: [(t) => `What happens if nobody does ${t} this week?`],
};

/** How many questions the other side of a card gets. */
export const OTHER_ASKS = 3;

/** The other side of a card: a line that says what the helper is doing, and a few questions, picked the same way on every
 *  screen for the same card and the same time asked (`turn` counts earlier asks about it, so asking again asks anew). */
export function otherSide(card: CardView, turn = 0): { text: string; asks: string[] } {
  const t = quote(card.card.text, 70);
  const label = card.card.label ?? null;
  const pool = [...(label ? OTHER[label] : []), ...OTHER.any];
  const start = (seed(card.id) + turn * OTHER_ASKS) % pool.length;
  const asks: string[] = [];
  for (let i = 0; asks.length < Math.min(OTHER_ASKS, pool.length); i++) {
    const q = (pool[(start + i) % pool.length] ?? OTHER.any[0] ?? String)(t);
    if (!asks.includes(q)) asks.push(oneLine(q, NOTE_LIMITS.ask));
  }
  return { text: `Arguing the other side of ${quote(card.card.text, 50)}, to test it, not to stop it.`, asks };
}

/** Prompts that fit any session of a kind, for a quiet room with nothing on the board to start from. */
const PROMPTS: Readonly<Record<Kind, readonly string[]>> = {
  meeting: ["What do we need to decide before we leave?", "What has changed since last time that everyone should hear?", "Who is waiting on something from this group?"],
  brainstorm: ["What would we do with twice the time, or half?", "What would a newcomer find strange about how we do this today?", "What is the most boring idea that would still work?", "What would we try if it could not fail?"],
  build: ["What is the smallest thing we could show someone today?", "What are we building that nobody asked for?", "What breaks first if ten times as many people use it?"],
  review: ["What would a first-time user try first?", "What did we almost not notice?", "What should stay exactly as it is?"],
};

/**
 * A prompt for the room, built from the board when it can be: a lane with nothing in it, a card that leads, a question
 * nobody answered. `key` picks among them the same way on every screen.
 */
export function promptText(board: Board, kind: Kind, veiled: boolean, key: string): string {
  const options: string[] = [];
  const empty = board.lanes.filter((l) => l.cards.length === 0);
  if (board.cards > 0) for (const l of empty) options.push(`Nobody has written in ${l.lane.title} yet. ${l.lane.hint} What goes there?`);
  const all = board.lanes.flatMap((l) => l.cards);
  if (!veiled && board.votes > 0) {
    const top = [...all].sort((a, b) => b.votes - a.votes || a.card.at - b.card.at)[0];
    if (top && top.votes > 0) options.push(`${quote(top.card.text, 50)} has the most votes. What would make it twice as good?`);
  }
  const asked = all.filter((c) => c.card.label === "question" || /\?\s*$/.test(c.card.text));
  if (asked.length > 0) options.push(`Who can answer ${quote(asked[seed(key) % asked.length]?.card.text ?? "", 60)}?`);
  const newest = [...all].sort((a, b) => b.card.at - a.card.at)[0];
  if (newest) options.push(`Take ${quote(newest.card.text, 50)} one step further. What comes right after it?`);
  options.push(...PROMPTS[kind]);
  return options[seed(key) % options.length] ?? PROMPTS[kind][0] ?? "";
}

// ---------------------------------------------------------------- riding along

/** How long the room must be quiet, with the session going, before the helper offers a prompt. */
export const QUIET_MS = 2 * 60_000;
/** A quiet prompt is offered only after something happened in the session: an empty room that nobody is in is not quiet. */
export const QUIET_AFTER_ACTIVITY_MS = 30 * 60_000;

/** When people last moved in the room: the newest card, vote, reaction or stack. The helper's own notes do not count,
 *  so its words never keep a room "busy". */
export function lastActivity(entries: Iterable<Entry<Item>>): number {
  let at = 0;
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card" || v.t === "vote" || v.t === "react" || v.t === "stack") at = Math.max(at, v.at);
  }
  return at;
}

/** When the next quiet prompt is due, or null when none is: the helper is not riding along, a round is on, nothing has
 *  happened yet, or the room has been still for so long that nobody is in it. One prompt per lull: its note's id is the
 *  lull's (`quietKey`), so it is written once however many screens see the quiet. */
export function quietDue(helper: HelperIn | null, last: number, now: number, roundOn: boolean): number | null {
  if (helper?.mode !== "along" || roundOn || last === 0) return null;
  if (now - last > QUIET_AFTER_ACTIVITY_MS) return null;
  return Math.max(last, helper.at) + QUIET_MS;
}
/** The lull a quiet prompt belongs to. */
export const quietKey = (last: number): string => last.toString(36);

/** Whose screen writes the notes the helper brings by itself (a quiet room, a part's end): the person who invited it when
 *  they are here, else whoever comes first among those here who can write. One screen, so a note is written once. */
export function writerOf(helper: HelperIn, here: readonly string[]): string | null {
  if (here.includes(helper.by.id)) return helper.by.id;
  return [...here].sort()[0] ?? null;
}

/** The helper's place in a session, as a person invites it. */
export const helperInvite = (by: { id: string; name: string }, at: number, mode: HelperIn["mode"] = "along"): HelperIn => ({ t: "helper", mode, by, at });

/** The parts of a session whose end the helper sums up once, riding along. */
export type PhaseEnd = "round" | "votes" | "live";
export const PHASE_SAID: Record<PhaseEnd, string> = {
  round: "The writing round is over.",
  votes: "The votes are in.",
  live: "The session has ended.",
};

/** The lanes' names by id, for a note's words. */
export const laneNames = (board: Board): Map<string, string> => new Map(board.lanes.map((l) => [l.lane.id, l.lane.title]));

/** How long ago a note was written, in a few words. */
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? "a minute ago" : `${m} minutes ago`;
  const h = Math.round(m / 60);
  return h === 1 ? "an hour ago" : `${h} hours ago`;
}

/** Who a note came from, as it says under the note. */
export function whyText(n: Pick<HelperNote, "why" | "by">): string {
  return n.why === "asked" ? `${n.by.name} asked` : n.why === "quiet" ? "The room went quiet" : "A part of the session ended";
}
