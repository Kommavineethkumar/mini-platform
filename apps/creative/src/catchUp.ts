// Catch up (Labs): opening a session you have been in before says, in one quiet line, what came in since you were last
// here (new cards and votes from other people, and from whom), marks those cards, and walks you through them one at a
// time. Idea from a marked.dev reference of a catch-up of missed updates
// (https://marked.dev/ref/68f1f129-653f-50a5-b10e-453a8694ac86); the walk, the faces of who wrote and the quiet
// marks that leave as you reach each card are Mini's own. Nothing here is sent anywhere: when you were last here is
// kept on this device only.
import { peerHue, peerInitials } from "@mini/kit";
import { onDevice } from "./kept";
import { NOT_LATE } from "./late";
import { hashOf } from "./lightUp";
import { wroteHere, type Board, type Entry, type Item } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const CATCH_UP_SETTING = "labsCatchUp";
/** The lab is on only when the setting is exactly `true`. */
export function catchUpLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[CATCH_UP_SETTING] === true;
}

/** The name of the line, for screen readers. */
export const CATCH_UP_LABEL = "Since you were here";

const KEY = (scope: string, session: string) => `creative.seen.${scope}.${session}`;

/** When this person last had the session open on this device, or null for the first visit (or no storage). */
export function lastSeen(scope: string, session: string): number | null {
  const v = Number(onDevice.getItem(KEY(scope, session)));
  return Number.isFinite(v) && v > 0 ? v : null;
}
/** Remembers now (or `at`) as the last time this person had the session open. */
export function markSeen(scope: string, session: string, at = Date.now()): void {
  onDevice.setItem(KEY(scope, session), String(Math.round(at)));
}

/** What came in since you were here: the new cards, the cards with new votes (how many each), and who. */
export interface CatchUp {
  /** Every card to walk through, in board order: new cards and cards with new votes. */
  steps: string[];
  /** The cards that are new. */
  cards: ReadonlySet<string>;
  /** New votes by card, left empty while the votes are hidden. */
  votes: ReadonlyMap<string, number>;
  /** All the new votes. */
  voteCount: number;
  /** Who wrote them, most recent first, each once. */
  people: string[];
  /** Names off (Labs): some of the new cards have no name, so `people` is not everyone who wrote. */
  unnamed?: true;
}

/**
 * Reads what came in after `since` from other people: cards still on the board and votes on them. While the votes are
 * hidden, votes are left out entirely (their count and who gave them would tell what the board hides). Null when
 * nothing came in. `late`: what was written before `since` but came after it (late.ts).
 */
export function catchUpOf(entries: readonly Entry<Item>[], board: Board, me: string, since: number, veiled: boolean, mine?: ReadonlySet<string>, late: ReadonlySet<string> = NOT_LATE): CatchUp | null {
  const onBoard = new Set<string>();
  for (const l of board.lanes) for (const c of l.cards) onBoard.add(c.id);
  const cards = new Set<string>();
  const votes = new Map<string, number>();
  const who: { name: string; at: number }[] = [];
  let voteCount = 0;
  let unnamed = false;
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card") {
      // A card an app wrote, or one brought in from last time, counts as new but names nobody.
      // Names off (Labs): a card with no name counts as new and names nobody; your own (`mine`) is not news to you.
      if ((v.at > since || late.has(e.id)) && v.by?.id !== me && !(v.anon && mine?.has(e.id)) && onBoard.has(e.id)) {
        cards.add(e.id);
        const by = wroteHere(v);
        if (by) who.push({ name: by.name, at: v.at });
        else if (v.anon) unnamed = true;
      }
    } else if (v.t === "vote" && !veiled) {
      if ((v.at > since || late.has(e.id)) && v.by.id !== me && onBoard.has(v.card)) {
        votes.set(v.card, (votes.get(v.card) ?? 0) + (v.n ?? 1));
        voteCount += v.n ?? 1;
        who.push({ name: v.by.name, at: v.at });
      }
    }
  }
  if (cards.size === 0 && voteCount === 0) return null;
  const steps: string[] = [];
  for (const l of board.lanes) for (const c of l.cards) if (cards.has(c.id) || votes.has(c.id)) steps.push(c.id);
  const people: string[] = [];
  for (const w of who.sort((a, b) => b.at - a.at)) {
    const name = w.name.trim();
    if (name && !people.includes(name)) people.push(name);
  }
  return { steps, cards, votes, voteCount, people, ...(unnamed ? { unnamed: true as const } : {}) };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Asha", "Asha and Ben", "Asha, Ben and 2 others". */
export function namesText(people: readonly string[]): string {
  if (people.length <= 1) return people[0] ?? "";
  if (people.length === 2) return `${people[0]} and ${people[1]}`;
  const rest = people.length - 2;
  return `${people[0]}, ${people[1]} and ${count(rest, "other", "others")}`;
}

/** The line: "Since you were here: 3 new cards and 5 votes, from Asha and Ben." */
export function catchUpText(c: CatchUp): string {
  const parts = [c.cards.size > 0 ? count(c.cards.size, "new card", "new cards") : "", c.voteCount > 0 ? count(c.voteCount, "vote", "votes") : ""].filter(Boolean);
  const from = namesText(c.people);
  // Names off (Labs): never let a list of names read as everyone who wrote.
  const tail = c.unnamed ? (from ? `, from ${from} and some without a name` : ", without names") : from ? `, from ${from}` : "";
  return `Since you were here: ${parts.join(" and ")}${tail}.`;
}

/** The walk's button: "Show me" first, then "Next (2 of 3)", and "Done" once every card has been reached. */
export function stepLabel(next: number, total: number): string {
  if (next === 0) return "Show me";
  return next >= total ? "Done" : `Next (${next + 1} of ${total})`;
}

/** The mark on a card: "New", or how many new votes it has. */
export function markText(isNew: boolean, votes: number): string {
  return isNew ? "New" : count(votes, "new vote", "new votes");
}

/** Up to three faces for the people in the line, in the colour each has here (a steady one of their own if not). */
export function facesOf(people: readonly string[], hues: ReadonlyMap<string, number>, max = 3): { name: string; initials: string; hue: number }[] {
  return people.slice(0, max).map((name) => ({ name, initials: peerInitials(name), hue: hues.get(name) ?? peerHue(hashOf(name)) }));
}
