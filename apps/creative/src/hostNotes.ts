// How it went, for the host (Labs): once a live session has ended, the person who hosted it can read a few kind notes on
// how it went: who took part, how evenly the voices were heard, which ideas drew people in, how the time flowed, and one
// or two things to try next time. Idea from Vinny's "Apps made together" prototype, whose team pulse and catch-up read a
// room's activity back to the people in it. What is Mini's own:
// - it is the host's quiet reading, not a scoreboard: nobody is ranked, counted against anyone or named as quiet, and the
//   faces sit in the order people first joined in, each a little larger for what they brought;
// - balance is a small beam that settles level, or leans, with one sentence that names nobody;
// - "drew people in" counts how many different people gathered around a card (votes, reactions, piling cards onto it),
//   not how many votes it got, so a card the whole room touched shows above one a few people voted for many times;
// - the flow is read back in plain words ("Votes began at minute 22"), and what to try next points at Mini's own tools.
// Everything is worked out on the host's device from the board, and who was here is kept on that device only. Nothing is
// sent anywhere, and nothing here is shown to anyone but the host. Hidden votes stay hidden here too.
import type { Card, CardReaction, Entry, Item, Kind, Person, Stack, Vote } from "./model";
import { layoutOf, shownLane } from "./laneItems";
import { onDevice } from "./kept";

/** Creative's own Labs switch, in its manifest (default off). */
export const HOST_NOTES_SETTING = "labsHostNotes";
/** The lab is on only when the setting is exactly `true`. */
export function hostNotesLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[HOST_NOTES_SETTING] === true;
}

/** The dialog's title and the button that opens it. */
export const HOST_NOTES_TITLE = "How it went";
/** The one line under the title: who sees these notes and where they come from. */
export const HOST_NOTES_SUB = "Only you see these notes. They are worked out on this device from the board.";

/** How many bars the flow is drawn with. */
export const FLOW_BARS = 12;
/** How many cards "drew people in" lists. */
export const DREW_MAX = 3;
/** How many people this device remembers being here, per session. */
export const SEEN_MAX = 200;

/** One person who took part, in the order they first joined in. `weight` is 0 for someone who only watched. */
export interface Taker { id: string; name: string; cards: number; votes: number; reactions: number; weight: number; first: number }

export type BalanceLevel = "alone" | "even" | "spread" | "leaning" | "few";
export interface Balance {
  level: BalanceLevel;
  /** The beam's tilt in degrees: 0 is level, up to 14 for a room where a few voices carried it. */
  tilt: number;
  /** One kind sentence that names nobody. */
  text: string;
}

export interface Drew { id: string; text: string; lane: string; people: number }

export interface FlowBar { cards: number; votes: number }

export interface HostNotes {
  minutes: number;
  /** Everyone who was here or added something while it ran. */
  came: number; wrote: number; voted: number; watched: number;
  /** Cards that were on the board before the session started. */
  before: number;
  takers: Taker[];
  balance: Balance;
  drew: Drew[];
  /** Why `drew` is empty, in words, when it is. */
  drewNote: string | null;
  bars: FlowBar[];
  moments: string[];
  next: string[];
}

export interface NotesInput {
  entries: readonly Entry<Item>[];
  kind: Kind;
  startedAt: number;
  endedAt: number;
  host: Person;
  /** People this device saw here while the host ran the session. */
  seen: readonly Person[];
  /** The votes are hidden: no counts, no vote order, no reactions. */
  veiled: boolean;
}

const MINUTE = 60_000;

/** Whole minutes, at least 1 for anything that ran at all. */
const wholeMinutes = (ms: number): number => (ms <= 0 ? 0 : Math.max(1, Math.round(ms / MINUTE)));
/** "minute 14" counted from the start, where the first minute is minute 1. */
const minuteOf = (at: number, start: number): number => Math.max(1, Math.floor((at - start) / MINUTE) + 1);

/** "1 card", "3 cards". */
const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/**
 * How evenly the cards came from the people who were here. Writing is a voice; votes and reactions are not counted here.
 * `writers` holds how many cards each person wrote, people who wrote nothing included as 0.
 */
export function balanceOf(writers: readonly number[]): Balance {
  const people = writers.length;
  const total = writers.reduce((a, b) => a + b, 0);
  if (people < 2) return { level: "alone", tilt: 0, text: "It was just you this time, so there is no balance to read." };
  if (total === 0) return { level: "spread", tilt: 0, text: "Nobody added a card while it ran, so the voices were the talk itself." };
  const sorted = [...writers].sort((a, b) => b - a);
  const wrote = writers.filter((w) => w > 0).length;
  const top = sorted[0] ?? 0;
  const topTwo = top + (sorted[1] ?? 0);
  const fair = total / people;
  // How far the busiest voice is above a fair share, from 0 (level) to 1 (one voice carried it).
  const lean = Math.min(1, Math.max(0, (top - fair) / Math.max(total - fair, 1)));
  const tilt = Math.round(lean * 14);
  if (wrote === people && top <= fair * 2) return { level: "even", tilt: Math.min(tilt, 2), text: "Everyone who came added something, and no one carried the room." };
  if (people >= 4 && topTwo / total >= 0.6 && wrote <= Math.ceil(people / 2)) {
    return { level: "few", tilt: Math.max(tilt, 9), text: `Most cards came from a few people: ${n(topTwo, "card", "cards")} of ${total} from two of the ${people} here.` };
  }
  if (wrote === people) return { level: "spread", tilt: Math.min(tilt, 5), text: "Everyone who came added something, with a few people adding more." };
  return { level: "leaning", tilt: Math.max(Math.min(tilt, 9), 4), text: `${wrote} of the ${people} people here added a card. The rest took part by listening${top > fair * 2 ? ", and one or two voices carried a lot" : ""}.` };
}

/** The balance of a session with cards that have no name to them. */
export const NO_NAMES_BALANCE = "Some cards have no name, so there is no telling how evenly they came.";

/** People who were here, by id, with the name they last had. Only a valid, bounded list is kept. */
export function readSeen(raw: string | null): Person[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const out: Person[] = [];
    for (const p of v.slice(0, SEEN_MAX)) {
      if (p && typeof p === "object" && typeof p.id === "string" && typeof p.name === "string" && p.id && p.name.trim() && p.id.length <= 256 && p.name.length <= 120) out.push({ id: p.id, name: p.name });
    }
    return out;
  } catch { return []; }
}

/** `seen` with `people` added (new ids at the end, names kept fresh), or `seen` itself when nothing changed. */
export function addSeen(seen: readonly Person[], people: readonly Person[]): readonly Person[] {
  let out: Person[] | null = null;
  for (const p of people) {
    const list: readonly Person[] = out ?? seen;
    const at = list.findIndex((q) => q.id === p.id);
    if (at >= 0 && list[at]?.name === p.name) continue;
    if (at < 0 && list.length >= SEEN_MAX) continue;
    out = [...list];
    if (at >= 0) out[at] = { id: p.id, name: p.name };
    else out.push({ id: p.id, name: p.name });
  }
  return out ?? seen;
}

const seenKey = (session: string): string => `creative.hostnotes.seen.${session}`;
/** Who this device saw here while the host ran `session`. */
export function loadSeen(session: string): Person[] {
  try { return readSeen(onDevice.getItem(seenKey(session))); } catch { return []; }
}
/** Keeps who was here, on this device only. */
export function saveSeen(session: string, seen: readonly Person[]): void {
  try { onDevice.setItem(seenKey(session), JSON.stringify(seen.slice(0, SEEN_MAX))); } catch { /* no storage: the notes count who added something */ }
}

/** The notes for a session that ran from `startedAt` to `endedAt`. Only what happened while it ran is read. */
export function hostNotesOf(input: NotesInput): HostNotes {
  const { entries, kind, startedAt, endedAt, host, seen, veiled } = input;
  const inside = (at: number) => at >= startedAt && at <= endedAt;
  const cards = new Map<string, Card>();
  const votes: Vote[] = [];
  const reacts: CardReaction[] = [];
  const stacks: Stack[] = [];
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card") cards.set(e.id, v);
    else if (v.t === "vote") votes.push(v);
    else if (v.t === "react") reacts.push(v);
    else if (v.t === "stack") stacks.push(v);
  }
  const before = [...cards.values()].filter((c) => c.at < startedAt).length;

  // Who took part, in the order they first joined in: the host first, then whoever came or added something.
  const takers = new Map<string, Taker>();
  const join = (p: Person, at: number) => {
    const t = takers.get(p.id);
    if (t) { t.name = p.name; if (at < t.first) t.first = at; return t; }
    const made: Taker = { id: p.id, name: p.name, cards: 0, votes: 0, reactions: 0, weight: 0, first: at };
    takers.set(p.id, made);
    return made;
  };
  join(host, startedAt - 1);
  // Someone who only watched has no moment of joining in, so they follow everyone who did, in the order they were seen.
  seen.forEach((p, i) => { join(p, endedAt + 1 + i); });
  const inCards = [...cards.entries()].filter(([, c]) => inside(c.at)).sort((a, b) => a[1].at - b[1].at);
  for (const [, c] of inCards) if (c.by) join(c.by, c.at).cards++;
  for (const v of votes) if (inside(v.at)) join(v.by, v.at).votes++;
  for (const r of reacts) if (inside(r.at)) join(r.by, r.at).reactions++;
  const list = [...takers.values()].sort((a, b) => a.first - b.first || a.name.localeCompare(b.name));
  for (const t of list) {
    // Writing counts most, then votes and reactions; never shown as a number, only as a face a little larger.
    const raw = t.cards * 3 + t.votes + (veiled ? 0 : t.reactions);
    t.weight = raw === 0 ? 0 : Math.min(1, Math.log2(1 + raw) / 5);
  }
  // Names off (Labs): with a card nobody put a name to, who wrote and who only watched is not known, and a face that stands there
  // with nothing to its name would say whose the card is. The faces are told alike then, by name, and nothing is said of who wrote.
  const unsigned = inCards.some(([, c]) => c.anon === true && !c.by);
  if (unsigned) {
    list.sort((a, b) => Number(b.id === host.id) - Number(a.id === host.id) || a.name.localeCompare(b.name));
    for (const t of list) { t.weight = 0.5; t.cards = 0; }
  }
  const wrote = list.filter((t) => t.cards > 0).length;
  const voted = list.filter((t) => t.votes > 0).length;
  const watched = unsigned ? 0 : list.filter((t) => t.cards === 0 && t.votes === 0 && t.reactions === 0).length;
  const balance: Balance = unsigned ? { level: "spread", tilt: 0, text: NO_NAMES_BALANCE } : balanceOf(list.map((t) => t.cards));

  // What drew people in: how many different people, other than whoever wrote it, gathered around each card.
  let drew: Drew[] = [];
  let drewNote: string | null = null;
  if (veiled) drewNote = "The votes are still hidden. Show them to see which ideas drew people in.";
  else {
    const around = new Map<string, Set<string>>();
    const touch = (card: string, who: string) => {
      const c = cards.get(card);
      if (!c || c.by?.id === who) return;
      let s = around.get(card);
      if (!s) { s = new Set(); around.set(card, s); }
      s.add(who);
    };
    for (const v of votes) touch(v.card, v.by.id);
    for (const r of reacts) touch(r.card, r.by.id);
    for (const s of stacks) touch(s.onto, s.by.id);
    const layout = layoutOf(entries, kind);
    const laneTitle = (lane: string) => layout.lanes.find((l) => l.id === shownLane(layout, lane))?.title ?? "";
    drew = [...around.entries()]
      .flatMap(([id, s]) => { const c = cards.get(id); return c ? [{ id, text: c.text, lane: laneTitle(c.lane), people: s.size, at: c.at }] : []; })
      .sort((a, b) => b.people - a.people || a.at - b.at)
      .slice(0, DREW_MAX)
      .map(({ at: _at, ...d }) => d);
    if (drew.length === 0) drewNote = cards.size === 0 ? "No cards went up this time." : "No card drew votes or reactions from other people yet.";
  }

  // How it flowed: cards and votes (and reactions, when they show) in even slices of the time it ran.
  const span = Math.max(endedAt - startedAt, 1);
  const bars: FlowBar[] = Array.from({ length: FLOW_BARS }, () => ({ cards: 0, votes: 0 }));
  const barAt = (at: number): FlowBar => bars[Math.min(FLOW_BARS - 1, Math.max(0, Math.floor(((at - startedAt) / span) * FLOW_BARS)))] ?? { cards: 0, votes: 0 };
  for (const [, c] of inCards) barAt(c.at).cards++;
  const inVotes = votes.filter((v) => inside(v.at));
  const inReacts = veiled ? [] : reacts.filter((r) => inside(r.at));
  for (const v of inVotes) barAt(v.at).votes++;
  for (const r of inReacts) barAt(r.at).votes++;

  const minutes = wholeMinutes(endedAt - startedAt);
  const moments: string[] = [];
  const firstCard = inCards[0]?.[1];
  if (firstCard) {
    const m = Math.floor((firstCard.at - startedAt) / MINUTE);
    moments.push(m < 1 ? "The first card went up within a minute." : `The first card went up after ${n(m, "minute", "minutes")}.`);
  }
  // The busiest slice, said by the minute it started, when it stood out from the rest.
  let busiest = 0;
  bars.forEach((b, i) => { const best = bars[busiest]; if (best && b.cards + b.votes > best.cards + best.votes) busiest = i; });
  const busy = bars[busiest] ?? { cards: 0, votes: 0 };
  if (busy.cards + busy.votes >= 3 && minutes >= 4) {
    const at = minuteOf(startedAt + (span * busiest) / FLOW_BARS, startedAt);
    const what = busy.cards >= busy.votes ? n(busy.cards, "card", "cards") : n(busy.votes, "vote", "votes");
    moments.push(`It was busiest around minute ${at}, with ${what}.`);
  }
  const firstVote = inVotes.reduce<number | null>((m, v) => (m === null || v.at < m ? v.at : m), null);
  if (firstVote !== null && !veiled) moments.push(`Votes began at minute ${minuteOf(firstVote, startedAt)}.`);
  // The longest quiet stretch between two things happening, when it was long enough to notice.
  const times = [startedAt, ...inCards.map(([, c]) => c.at), ...inVotes.map((v) => v.at), ...inReacts.map((r) => r.at), endedAt].sort((a, b) => a - b);
  let gap = 0;
  let gapAt = startedAt;
  times.reduce((prev, at) => { if (at - prev > gap) { gap = at - prev; gapAt = prev; } return at; });
  if (inCards.length > 0 && gap >= Math.max(3 * MINUTE, span * 0.2)) {
    // Where the stretch sits is said by its middle.
    const mid = (gapAt + gap / 2 - startedAt) / span;
    const where = mid < 0.3 ? "near the start" : mid > 0.7 ? "near the end" : "in the middle";
    moments.push(`There was a quiet stretch of about ${n(wholeMinutes(gap), "minute", "minutes")} ${where}.`);
  }

  // For next time: at most two, the most useful first, each pointing at something Mini already has.
  const next: string[] = [];
  const came = list.length;
  if (balance.level === "few" || balance.level === "leaning") next.push("A writing round gives everyone a few quiet minutes to write before anyone sees the cards. It is in the session's More menu.");
  if (watched >= 2 && came >= 4) next.push("A few people only watched. Asking everyone for one card near the start helps quieter people begin.");
  if (firstCard && firstCard.at - startedAt > Math.max(5 * MINUTE, span * 0.25)) next.push("The first card took a while. A starter card, or a prompt from the session helper, can get people going sooner.");
  if (!veiled && firstVote !== null && (firstVote - startedAt) / span > 0.85 && inCards.length >= 4) next.push("Votes came right at the end. Opening voting a little earlier gives good ideas time to gather people.");
  if (!veiled && inCards.length >= 6) {
    const touched = new Set([...votes.map((v) => v.card), ...reacts.map((r) => r.card)]);
    const lonely = inCards.filter(([id]) => !touched.has(id)).length;
    if (lonely / inCards.length >= 0.5) next.push("Half the cards drew no votes or reactions. Moving the best ones to a shortlist helps the room narrow down together.");
  }
  if (next.length === 0 && came >= 2 && inCards.length > 0) next.push("This one flowed well. Doing the same again is a fine plan.");

  return { minutes, came, wrote, voted, watched, before, takers: list, balance, drew, drewNote, bars, moments, next: next.slice(0, 2) };
}

/** The opening line of the notes: how long and how many, in one sentence. */
export function openingLine(notes: Pick<HostNotes, "minutes" | "came" | "wrote" | "voted" | "watched">): string {
  const parts = [`${n(notes.came, "person", "people")} came`];
  if (notes.wrote > 0) parts.push(`${notes.wrote} added cards`);
  if (notes.voted > 0) parts.push(`${notes.voted} voted`);
  if (notes.watched > 0) parts.push(`${notes.watched} watched`);
  const last = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts.join("");
  return `It ran for ${n(notes.minutes, "minute", "minutes")}. ${last}.`;
}

/** The notes as plain text, for Copy. */
export function notesText(title: string, notes: HostNotes): string {
  const lines = [`${HOST_NOTES_TITLE}: ${title}`, "", openingLine(notes), notes.balance.text, ""];
  if (notes.drew.length > 0) {
    lines.push("What drew people in:");
    for (const d of notes.drew) lines.push(`- ${d.text} (${d.lane}, ${n(d.people, "person", "people")})`);
    lines.push("");
  }
  if (notes.moments.length > 0) { lines.push("How it flowed:", ...notes.moments.map((m) => `- ${m}`), ""); }
  if (notes.next.length > 0) lines.push("For next time:", ...notes.next.map((m) => `- ${m}`));
  return lines.join("\n").trimEnd();
}
