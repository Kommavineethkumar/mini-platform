// Agree together (Labs): the person running a session puts one card on the table, everyone here holds a button to say
// they agree, and the card is decided with their names on it. The idea comes from vibrant.design's "Hold to Delete
// Confirmation" by aadi (https://vibrant.design/feed/g830j8v-hold-to-delete-confirmation), a delete dialog whose wide
// button is cut into segments that fill while it is held. Nothing is copied. What is Mini's own:
// - the hold is turned from "are you sure you want to lose this" into "I agree": a press that has to be meant, so a
//   decision is not made by one stray click, and nobody is counted who did not take part;
// - the button is cut into one segment per person here, and each person's segment fills when they agree, so the whole
//   room sees at a glance how near the group is, and who is still to say;
// - the person running the session decides when to call it: once everyone here agrees, or earlier if they choose, the
//   card moves to Decided (where the kind of session has that lane) and keeps a mark that says who agreed;
// - anyone can take their agreement back until the card is decided, and the card can be taken off the table;
// - the summary lists what was agreed together, with the names, so the record outlives the session.
// A keyboard or a screen reader presses the button once and that is the agreement: holding is for a pointer, where a
// stray click is easy, and is never the only way.
import { LIMITS, oneLine, type Card, type Entry, type Item, type Lane, type Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const AGREE_SETTING = "labsAgree";
/** The lab is on only when the setting is exactly `true`. */
export function agreeLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[AGREE_SETTING] === true;
}

/** The card on the table: one at a time, kept at its own place in the session. Taking it off deletes this entry. */
export interface Call { t: "call"; card: string; by: Person; at: number }
export const CALL_ID = "call";
/** One person's agreement to the card on the table, at a place of its own per card and person. */
export interface Agree { t: "agree"; card: string; by: Person; at: number }
export const agreeId = (card: string, person: string): string => `ag:${card}:${person}`;
/** A card the group agreed on: who called it, when, and who agreed. */
export interface Sealed { t: "sealed"; card: string; with: Person[]; by: Person; at: number }
export const sealedId = (card: string): string => `sealed:${card}`;

/** The most names a decided card keeps. */
export const SEALED_MAX = 50;
/** How long a pointer holds the button to agree. */
export const HOLD_MS = 900;
/** The most segments the button is cut into; beyond that each segment stands for a few people. */
export const SEGMENTS_MAX = 12;

const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isPerson = (x: unknown): x is Person =>
  typeof x === "object" && x !== null && isText((x as Person).id, LIMITS.id) && isText((x as Person).name, LIMITS.name);
const only = (x: Record<string, unknown>, keys: readonly string[]) => Object.keys(x).every((k) => keys.includes(k));

/** Why a value cannot be stored as a call, an agreement or a decided card; null when it can. Who and when are checked
 *  with every other item. */
export function agreeProblem(x: Record<string, unknown>): string | null {
  if (x.t === "sealed") {
    if (!only(x, ["t", "card", "with", "by", "at"])) return "The decided card cannot be read.";
    if (!isText(x.card, LIMITS.id)) return "The decision does not say which card it is for.";
    return Array.isArray(x.with) && x.with.length <= SEALED_MAX && x.with.every(isPerson) ? null : "The decision does not say who agreed.";
  }
  if (!only(x, ["t", "card", "by", "at"])) return x.t === "call" ? "The card on the table cannot be read." : "The agreement cannot be read.";
  if (isText(x.card, LIMITS.id)) return null;
  return x.t === "call" ? "Say which card goes on the table." : "The agreement does not say which card it is for.";
}

/** Why a call, an agreement or a decided card is at the wrong place; null when it is where it belongs. */
export function agreePlaceProblem(id: string, value: { t?: unknown; card?: unknown; by?: unknown }): string | null {
  const t = value.t;
  if ((t === "call") !== (id === CALL_ID)) return t === "call" ? "The card on the table has its own place in a session." : "This place holds the card on the table.";
  if (t === "agree" && id !== agreeId(String(value.card), String((value.by as Person | undefined)?.id))) return "An agreement has its own place in a session.";
  if (t === "sealed" && id !== sealedId(String(value.card))) return "A decided card has its own place in a session.";
  return null;
}

/** What the session says about agreeing: the card on the table and who agreed to it, and the cards already decided. */
export interface Agreement {
  /** The card on the table, while it is in the session and not decided yet. */
  call: { id: string; card: Card; by: Person; at: number } | null;
  /** Who agrees to the card on the table, the first to agree first. */
  agreed: Person[];
  /** Every decided card still in the session, by its id. */
  sealed: Map<string, Sealed>;
}

export function agreementOf(entries: Iterable<Entry<Item>>): Agreement {
  const cards = new Map<string, Card>();
  const sealed = new Map<string, Sealed>();
  const agrees: { value: Agree; at?: number }[] = [];
  let call: Call | null = null, since: number | undefined;
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card") cards.set(e.id, v);
    else if (v.t === "call" && e.id === CALL_ID) { call = v; since = e.at; }
    // One on its way counts at once: it has only this computer's time until the portal took it.
    else if (v.t === "agree") agrees.push({ value: v, ...((e as { pending?: true }).pending ? {} : { at: e.at }) });
    else if (v.t === "sealed" && e.id === sealedId(v.card)) sealed.set(v.card, v);
  }
  for (const id of [...sealed.keys()]) if (!cards.has(id)) sealed.delete(id);
  const card = call ? cards.get(call.card) : undefined;
  if (!call || !card || sealed.has(call.card)) return { call: null, agreed: [], sealed };
  const on = call.card;
  // Someone who agreed as the card was taken off, or without a connection, left theirs behind. Put on the table again, the card starts
  // with nobody: by the portal's own order, since people's clocks differ.
  const now = agrees.filter((a) => since === undefined || a.at === undefined || a.at >= since).map((a) => a.value);
  const agreed = now.filter((a) => a.card === on).sort((a, b) => a.at - b.at || (a.by.id < b.by.id ? -1 : 1)).map((a) => a.by);
  return { call: { id: on, card, by: call.by, at: call.at }, agreed: unique(agreed), sealed };
}

const unique = (people: readonly Person[]): Person[] => {
  const seen = new Set<string>();
  return people.filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
};

/** One segment of the button: the people it stands for, and how many of them agree. */
export interface Segment { people: Person[]; agreed: number }

/**
 * The button's segments: one per person here or who agreed (someone who agreed and then left still counts), those who
 * agree first. With more people than segments, each segment stands for a few, and fills when all of them agree.
 */
export function segmentsOf(here: readonly Person[], agreed: readonly Person[], max = SEGMENTS_MAX): Segment[] {
  const yes = new Set(agreed.map((p) => p.id));
  const people = unique([...agreed, ...here]);
  if (people.length === 0) return [];
  const per = Math.ceil(people.length / max);
  const out: Segment[] = [];
  for (let i = 0; i < people.length; i += per) {
    const group = people.slice(i, i + per);
    out.push({ people: group, agreed: group.filter((p) => yes.has(p.id)).length });
  }
  return out;
}

/** Whether everyone here agrees: there is someone here, and nobody here is still to say. */
export function everyoneAgrees(here: readonly Person[], agreed: readonly Person[]): boolean {
  const yes = new Set(agreed.map((p) => p.id));
  return here.length > 0 && here.every((p) => yes.has(p.id));
}

const and = (names: readonly string[]): string =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** How near the room is, in words: "Nobody has agreed yet", "2 of 5 here agree", "Everyone here agrees". */
export function agreeText(here: readonly Person[], agreed: readonly Person[]): string {
  if (agreed.length === 0) return "Nobody has agreed yet";
  if (here.length === 0) return agreed.length === 1 ? "1 person agrees" : `${agreed.length} people agree`;
  if (everyoneAgrees(here, agreed)) return here.length === 1 ? "Everyone here agrees" : `All ${here.length} here agree`;
  const yes = new Set(agreed.map((p) => p.id));
  const n = here.filter((p) => yes.has(p.id)).length;
  const away = agreed.length - n;
  return `${n} of ${here.length} here agree${away > 0 ? `, and ${away} who left` : ""}`;
}

/** Who agreed, for a decided card's mark: "Agreed by Ana, Ben and 3 more". */
export function sealText(with_: readonly Person[], shown = 2): string {
  if (with_.length === 0) return "Decided";
  const names = with_.map((p) => p.name);
  if (names.length <= shown + 1) return `Agreed by ${and(names)}`;
  return `Agreed by ${names.slice(0, shown).join(", ")} and ${names.length - shown} more`;
}

/** Every name, for the mark's tooltip and for a screen reader. */
export function sealNames(with_: readonly Person[]): string {
  return with_.length === 0 ? "Decided" : `Agreed by ${and(with_.map((p) => p.name))}`;
}

/** What the status line says once a card is decided. */
export function sealSaid(text: string, with_: readonly Person[], lane: string | null): string {
  const who = with_.length === 1 ? "1 person" : `${with_.length} people`;
  return `Decided${lane ? ` and moved to ${lane}` : ""}: ${oneLine(text, 60)}. ${who} agreed.`;
}

/** The lane a decided card moves to: the session's "decided" lane, when its kind has one. */
export function decidedLane(lanes: readonly Lane[]): Lane | null {
  return lanes.find((l) => l.id === "decided") ?? null;
}

/** The summary's list of what the group agreed on, decided first first; "" when nothing was. */
export function sealedSummary(sealed: ReadonlyMap<string, Sealed>, cards: ReadonlyMap<string, Card>): string {
  const rows = [...sealed.values()].sort((a, b) => a.at - b.at).flatMap((s) => {
    const c = cards.get(s.card);
    return c ? [`- ${oneLine(c.text, 200)}${s.with.length ? ` (${and(s.with.map((p) => p.name))})` : ""}`] : [];
  });
  return rows.length ? `\n## Agreed together\n\n${rows.join("\n")}\n` : "";
}
