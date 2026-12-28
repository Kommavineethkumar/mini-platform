// Calm when the connection drops (Labs, `labsSteady`, off by default): what a person sees while the link to a live
// session is down, as it comes back, and when a change made offline meets someone else's change to the same card.
//
// The room already keeps every change on this device while offline and sends it when the link is back (the SDK's
// durable outbox). What was missing is the feel of it: how many changes are waiting and that they are safe, a pill that
// calms down instead of spinning forever, each waiting card ticking in as it lands, the cards that came in while you were
// away lighting up once, and, when two people changed the same card, both versions side by side with a plain choice
// instead of one of them quietly disappearing.
//
// Everything here is pure: the words, the phases, which cards are waiting, which arrived, what a clash is and what each
// choice writes. Steady.tsx turns it into the pill, the marks on the cards and the two-versions sheet.
import { withRecord } from "./cardRecord";
import type { Card, Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const STEADY_SETTING = "labsSteady";
export function steadyLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[STEADY_SETTING] === true;
}

/** A drop shorter than this shows nothing at all (the same short wait as the board's skeleton). */
export const DROP_SHOW_MS = 250;
/** After this long offline the pill stops looking busy: it says the work is safe and you can carry on. */
export const DROP_REST_MS = 20_000;
/** "Back online" stays this long, and longer when there is something new to look at. */
export const BACK_MS = 2_400;
export const BACK_NEW_MS = 5_200;
/** Sending can't take forever in the pill's eyes: past this, it says back online and lets the room keep going. */
export const SYNC_GIVE_UP_MS = 8_000;
/** How long a card that just landed or arrived keeps its mark. */
export const MARK_MS = 1_600;
/** Between one waiting card ticking in and the next, so they land one after another, not all at once. */
export const TICK_GAP_MS = 90;

/** What the pill is showing. `steady` shows nothing. */
export type Phase = "steady" | "reconnecting" | "resting" | "sending" | "back";

interface EntryLike { id: string; value: unknown; pending?: boolean }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isCard = (x: unknown): x is Card => isRecord(x) && x.t === "card" && typeof x.text === "string" && typeof x.lane === "string";

/**
 * The cards with a change of this person's still waiting to be sent: a card added or edited here, and a card whose
 * vote, reaction or stack (any entry that names a `card`) changed here. In the order the entries come.
 */
export function waitingCards(entries: readonly EntryLike[]): string[] {
  const out = new Set<string>();
  for (const e of entries) {
    if (e.pending !== true) continue;
    if (isCard(e.value)) out.add(e.id);
    else if (isRecord(e.value) && typeof e.value.card === "string") out.add(e.value.card);
  }
  return [...out];
}

/** How many of this person's writes are waiting, whatever they are (a card, a vote, a rule). */
export function waitingCount(entries: readonly EntryLike[]): number {
  let n = 0;
  for (const e of entries) if (e.pending === true) n++;
  return n;
}

/** The ids of every card on the board now. */
export function cardIds(entries: readonly EntryLike[]): Set<string> {
  const ids = new Set<string>();
  for (const e of entries) if (isCard(e.value)) ids.add(e.id);
  return ids;
}

/** Cards that came in from other people while the link was down: on the board now, not there when it dropped. */
export function arrivedWhileAway(before: ReadonlySet<string>, entries: readonly EntryLike[], me: string): { ids: string[]; people: string[] } {
  const ids: string[] = [];
  const people: string[] = [];
  for (const e of entries) {
    if (!isCard(e.value) || before.has(e.id) || e.pending === true) continue;
    const by = e.value.by;
    if (by?.id === me) continue;
    ids.push(e.id);
    const name = by?.name.trim();
    if (name && !people.includes(name)) people.push(name);
  }
  return { ids, people };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The pill's words for each phase. Short: the line above the board already says the whole thing once. */
export function pillWords(phase: Phase, o: { waiting: number; sent: number; fresh: number }): string {
  switch (phase) {
    case "reconnecting":
      return o.waiting > 0 ? `Reconnecting · ${plural(o.waiting, "change", "changes")} kept here` : "Reconnecting";
    case "resting":
      return o.waiting > 0 ? `Offline · ${o.waiting === 1 ? "your change is" : `your ${o.waiting} changes are`} safe here` : "Offline · you can keep working";
    case "sending":
      return o.waiting > 0 ? `Sending ${plural(o.waiting, "change", "changes")}` : "Sending";
    case "back": {
      const parts = ["Back online"];
      if (o.sent > 0) parts.push(`${o.sent} sent`);
      return parts.join(" · ");
    }
    default:
      return "";
  }
}

/** The button on "Back online" when cards came in while away. */
export function freshWords(n: number): string {
  return n === 1 ? "Show the new card" : `Show ${n} new cards`;
}

/** Said once to a screen reader when the link is back (the pill itself is hidden from it). */
export function backSaid(sent: number, fresh: number, people: readonly string[]): string {
  const parts = ["Back online."];
  if (sent > 0) parts.push(`${plural(sent, "change", "changes")} sent.`);
  if (fresh > 0) parts.push(`${plural(fresh, "new card", "new cards")}${people.length ? ` from ${namesText(people)}` : ""}.`);
  return parts.join(" ");
}

export function namesText(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

// ---------------------------------------------------------------- the drop, step by step

/** What the hook remembers about one drop: when it began, what was on the board, every card that waited. */
export interface Drop {
  at: number;
  before: ReadonlySet<string>;
  waited: ReadonlySet<string>;
  /** When the link came back; undefined while it is still down. */
  back?: number;
}

export function startDrop(at: number, entries: readonly EntryLike[]): Drop {
  return { at, before: cardIds(entries), waited: new Set(waitingCards(entries)) };
}

/** Each render while a drop lasts adds the cards waiting now, so a card added offline is counted once it lands. */
export function noteWaiting(d: Drop, entries: readonly EntryLike[]): Drop {
  const now = waitingCards(entries);
  if (now.every((id) => d.waited.has(id))) return d;
  return { ...d, waited: new Set([...d.waited, ...now]) };
}

/** How many of the cards that waited have now landed (not counting ones still waiting or in a clash). */
export function landed(d: Drop, entries: readonly EntryLike[], clashed: ReadonlySet<string> = new Set()): string[] {
  const still = new Set(waitingCards(entries));
  const here = cardIds(entries);
  // A vote's card is in `waited` too; it counts when the card is still on the board.
  return [...d.waited].filter((id) => !still.has(id) && !clashed.has(id) && here.has(id));
}

/** Which phase the pill is in, from the facts: whether the link is down, for how long, and what is still waiting. */
export function phaseAt(o: { offline: boolean; since: number; now: number; waiting: number; back?: number; shown: boolean }): Phase {
  if (o.offline) {
    const long = o.now - o.since;
    if (long < DROP_SHOW_MS) return "steady";
    return long >= DROP_REST_MS ? "resting" : "reconnecting";
  }
  if (o.back === undefined || !o.shown) return "steady";
  if (o.waiting > 0 && o.now - o.back < SYNC_GIVE_UP_MS) return "sending";
  return "back";
}

// ---------------------------------------------------------------- two versions of a card

/**
 * Two people changed the same card and the room could not put both changes together (the same words, or one moved it
 * one way and one the other, or one removed it): both versions, side by side, and a plain choice.
 */
export type Clash =
  | { kind: "words"; id: string; mine: Card; theirs: Card; by: string }
  | { kind: "moved"; id: string; mine: Card; theirs: Card; by: string }
  | { kind: "gone"; id: string; mine: Card; by: string };

/** The room's conflict, as a clash a person can settle, or null when there is nothing they would see differently. */
export function clashOf(e: { id: string; mine: unknown; theirs: { value?: unknown; by?: string } | undefined }, nameOf: (id: string) => string | undefined): Clash | null {
  if (!isCard(e.mine)) return null;
  const mine = e.mine;
  const theirs = e.theirs?.value;
  const writer = e.theirs?.by;
  const by = (writer && nameOf(writer)) || (isCard(theirs) && theirs.by && theirs.by.id === writer ? theirs.by.name : "") || "Someone";
  if (!isCard(theirs)) return { kind: "gone", id: e.id, mine, by };
  if (mine.text.trim() !== theirs.text.trim() || (mine.label ?? null) !== (theirs.label ?? null)) return { kind: "words", id: e.id, mine, theirs, by };
  if (mine.lane !== theirs.lane) return { kind: "moved", id: e.id, mine, theirs, by };
  return null;
}

/** A clash for the same card replaces the one before it: only the newest two versions matter. */
export function queueClash(list: readonly Clash[], c: Clash): Clash[] {
  return [...list.filter((x) => x.id !== c.id), c];
}

/** The sheet's line under its title, in plain words. */
export function clashLine(c: Clash, laneName: (id: string) => string, offline: boolean): string {
  const when = offline ? "while you were offline" : "at the same moment as you";
  switch (c.kind) {
    case "words": return `${c.by} changed this card ${when}.`;
    case "moved": return `${c.by} moved it to ${laneName(c.theirs.lane)} ${when}; you moved it to ${laneName(c.mine.lane)}.`;
    case "gone": return `${c.by} removed this card ${when}.`;
  }
}

export function clashTitle(c: Clash): string {
  return c.kind === "gone" ? "A card you changed was removed" : c.kind === "moved" ? "This card went two ways" : "Two versions of this card";
}

/** The two or three choices, as their words, first one the calmest (it changes nothing). */
export function choicesOf(c: Clash, laneName: (id: string) => string): { id: Choice; label: string }[] {
  switch (c.kind) {
    case "words": return [{ id: "theirs", label: "Keep theirs" }, { id: "mine", label: "Use mine" }, { id: "both", label: "Keep both" }];
    case "moved": return [{ id: "theirs", label: `Leave in ${laneName(c.theirs.lane)}` }, { id: "mine", label: `Move to ${laneName(c.mine.lane)}` }];
    case "gone": return [{ id: "theirs", label: "Let it go" }, { id: "back", label: "Put it back" }];
  }
}
export type Choice = "theirs" | "mine" | "both" | "back";

/** What a choice writes. `patch` edits the card from the version on the board now; `add` writes a new card. */
export type Plan =
  | { do: "nothing" }
  | { do: "patch"; id: string; fields: Partial<Pick<Card, "text" | "lane" | "label">>; base: Card }
  | { do: "add"; card: Card };

export function planOf(c: Clash, choice: Choice, me: Person, now: number): Plan {
  if (choice === "theirs") return { do: "nothing" };
  if (c.kind === "gone") {
    // Put back as a new card with the words written here; who first wrote it stays theirs.
    const { t, text, lane, by, label } = c.mine;
    return { do: "add", card: { t, text, lane, at: now, ...(by ? { by } : { by: me }), ...(label !== undefined ? { label } : {}), ...withRecord(c.mine) } };
  }
  if (choice === "both" && c.kind === "words") {
    // Mine goes beside theirs, in the lane theirs is in now, as this person's own card.
    return { do: "add", card: { t: "card", text: c.mine.text, lane: c.theirs.lane, by: me, at: now, ...(c.mine.label != null ? { label: c.mine.label } : {}), ...withRecord(c.mine) } };
  }
  const fields: Partial<Pick<Card, "text" | "lane" | "label">> = {};
  if (c.mine.text !== c.theirs.text) fields.text = c.mine.text;
  if (c.mine.lane !== c.theirs.lane) fields.lane = c.mine.lane;
  if ((c.mine.label ?? null) !== (c.theirs.label ?? null)) fields.label = c.mine.label ?? null;
  return Object.keys(fields).length ? { do: "patch", id: c.id, fields, base: c.theirs } : { do: "nothing" };
}

/** Said once a choice is made, in the status line. */
export function settledSaid(c: Clash, choice: Choice): string {
  if (choice === "theirs") return c.kind === "gone" ? "The card stays removed." : `Kept ${c.by}’s version.`;
  if (choice === "both") return "Kept both: yours is a new card beside theirs.";
  if (choice === "back") return "The card is back with your words.";
  return c.kind === "moved" ? "Moved it where you put it." : "Your version is on the board.";
}

// ---------------------------------------------------------------- words that differ

export interface Piece { text: string; changed: boolean }

/**
 * `next` in pieces, each marked when it is not in `from`: words compared one by one (spaces kept with their word), so the
 * sheet can light just what differs. Long texts fall back to one changed piece rather than doing a lot of work.
 */
export function wordsDiff(from: string, next: string): Piece[] {
  if (from === next) return next ? [{ text: next, changed: false }] : [];
  // Each word carries the spaces after it; words are compared without them, so "launch" at the end still matches
  // "launch " in the middle.
  const words = (s: string) => s.match(/^\s+|\S+\s*/g) ?? [];
  const a = words(from).map((w) => w.trim()), bt = words(next), b = bt.map((w) => w.trim());
  if (a.length * b.length > 40_000) return [{ text: next, changed: true }];
  // Longest common run of words, by the usual table.
  const n = a.length, m = b.length;
  // table[i * w + j]: the longest common run of a[i..] and b[j..].
  const w = m + 1, table = new Array<number>((n + 1) * w).fill(0), at = (i: number, j: number) => table[i * w + j] ?? 0;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i * w + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: Piece[] = [];
  const push = (text: string, changed: boolean) => {
    const last = out[out.length - 1];
    // A lone run of spaces (only ever at the very start) never makes a change on its own.
    if (last && (last.changed === changed || /^\s+$/.test(text))) last.text += text;
    else out.push({ text, changed: changed && !/^\s+$/.test(text) });
  };
  let i = 0, j = 0;
  while (j < m) {
    const word = bt[j] ?? "";
    if (i < n && a[i] === b[j]) { push(word, false); i++; j++; }
    else if (i < n && at(i + 1, j) >= at(i, j + 1)) i++;
    else { push(word, true); j++; }
  }
  return out;
}
