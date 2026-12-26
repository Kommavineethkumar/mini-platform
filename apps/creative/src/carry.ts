// Take a session to another project (Labs, `labsCarry`): cards a person picked, or only a session's shape (its kind, voting
// rules and lanes, never a card), go to another of their projects or workspaces. The person chooses the place in Mini's own dialog
// (`mini.places.take`), so Creative never learns which places there are nor which was chosen. There, a sheet shows everything
// that came (CarrySheet.tsx) and nothing is written before the person presses. Nothing is written in the place it came from.
//
// What never goes: who wrote or voted, votes and any order made from them, answers, reactions, comments, links to tasks, ids.
// The names people gave their lanes are words they wrote: they go only where cards may go, which Mini's dialog sees to (`withWords`),
// and anywhere else a shape has the lanes of its kind.
// Pure but for `takeCarry`: the screens and the tests share these functions.
import { cutWords, mini, type MiniPlaces } from "@mini/sdk";
import type { CollabScope } from "@mini/types/collab";
import { byWritten, handoffId, HANDOFF_MAX_AGE_MS } from "./handoff";
import { isShape, shapeLanes, type ShapeLane } from "./laneShape";
import { budgetText, defaultTitle, FREE_VOTES, isKind, isLabel, LANES, LIMITS, MAX_BUDGET, type Card, type CardView, type Kind, type Label, type Lane, type Person, type VoteRules } from "./model";

/** Creative's own Labs switch, in its manifest (default off). It gates what is offered here; what arrives is always taken in. */
export const CARRY_SETTING = "labsCarry";
export function carryLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[CARRY_SETTING] === true;
}

export const TAKE_CARDS = "Take to another project…";
export const TAKE_SHAPE = "Use this shape in another project…";

export const CARRY_KEY = "carry";
export const CARRY_V = 1;
export const CARRY_LIMITS = { cards: 60, text: LIMITS.text, title: LIMITS.title, place: LIMITS.name, bytes: 60 * 1024 } as const;

export interface CarryCard { text: string; lane: string; label?: Label }
export interface Carry {
  v: 1; id: string; at: number; carries: "words" | "shape"; title: string; kind: Kind;
  /** With a shape. Absent when they could not be read. */
  rules?: VoteRules;
  /** With a shape: the session's own lanes, in order. Absent for the lanes of its kind. */
  lanes?: ShapeLane[];
  cards: CarryCard[];
  from: { place: string };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const lines = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** A place as people know it, or "" for a workspace on this device, whose name may only be an id. */
export function placeName(scope: Pick<CollabScope, "kind" | "label">): string {
  return line(scope.label.project || (scope.kind === "personal" ? "" : scope.label.workspace)).slice(0, CARRY_LIMITS.place);
}

interface From { title: string; kind: Kind; place: string }
const base = (s: From, carries: Carry["carries"], id: string, at: number) =>
  ({ v: CARRY_V, id, at, carries, title: cutWords(line(s.title), CARRY_LIMITS.title) || "Session", kind: s.kind, from: { place: s.place } }) as const;

/** A card's words, with the address of a link card (media.ts) under them. */
const wordsOf = (c: Card): string => (c.media?.k === "link" && !c.text.includes(c.media.url) ? `${c.text}\n${c.media.url}` : c.text);

/** What of a card goes along: its words, lane and label. */
export const carryCard = (c: Card): CarryCard => ({ text: cutWords(lines(wordsOf(c)), CARRY_LIMITS.text), lane: c.lane, ...(isLabel(c.label) ? { label: c.label } : {}) });

/** The picked cards: their words, lane and label. `byVotes` says that they stand in an order made from votes, which stays here. */
export function carryWords(s: From, cards: readonly CardView[], byVotes = false, id = handoffId(), at = Date.now()): Carry {
  const going = byVotes ? [...cards].sort(byWritten) : cards;
  return { ...base(s, "words", id, at), cards: going.map(({ card }) => carryCard(card)) };
}

/** Only how the session is set up: no card, and neither its name nor its project's. Its lanes go along only where words may. `rules` null: they could not be read. */
export function carryShape(kind: Kind, rules: VoteRules | null, id = handoffId(), at = Date.now(), lanes?: readonly ShapeLane[]): Carry {
  return { ...base({ title: defaultTitle(kind, at), kind, place: "" }, "shape", id, at), ...(rules ? { rules: { votes: rules.votes, hidden: rules.hidden } } : {}), ...(lanes ? { lanes: lanes.map((l) => ({ ...l })) } : {}), cards: [] };
}

/** Said when a picked card is a picture or a file, whose words alone would be no use there. */
export const TAKE_PICTURES = "Pictures and files stay in this session. Select only cards with words and try again.";
export const hasPictures = (cards: readonly CardView[]): boolean => cards.some(({ card }) => card.media !== undefined && card.media.k !== "link");

/** Why these cards cannot go in one step, or null when they can: none is left behind without a word. */
export function carryTooMuch(c: Carry): string | null {
  if (c.cards.length > CARRY_LIMITS.cards) return `Take at most ${CARRY_LIMITS.cards} cards at a time. Select fewer and try again.`;
  return new TextEncoder().encode(JSON.stringify({ [CARRY_KEY]: c })).length > CARRY_LIMITS.bytes ? "These cards have too many words to take in one step. Select fewer and try again." : null;
}

const placesApi = (): MiniPlaces | undefined => { try { return (mini as { places?: MiniPlaces }).places; } catch { return undefined; } };

export const TAKE_REFUSED = {
  hidden: "Not while you are presenting or sharing your screen.",
  nowhere: "You have no other project to take this to yet.",
  refused: "Mini did not let Creative take this to another project.",
  failed: "This could not be taken to another project. Try again.",
} as const;
/** What to say when it did not go; `problem` when that is a fault rather than how things are now. */
export interface Told { text: string; problem: boolean }

/** Asks the shell where it goes. `named`: what the shell's dialog calls it, which stays in this window. Null when there is nothing to say: it went there, or the person changed their mind. */
export async function takeCarry(c: Carry, named = c.title): Promise<Told | null> {
  const much = carryTooMuch(c);
  if (much) return { text: much, problem: false };
  const n = c.cards.length, { lanes, ...plain } = c;
  const said = await Promise.resolve().then(() => placesApi()?.take?.({
    view: "main", params: { [CARRY_KEY]: plain }, ...(lanes ? { withWords: { [CARRY_KEY]: c } } : {}), carries: c.carries,
    what: { title: cutWords(line(named), CARRY_LIMITS.title) || c.title, ...(n > 0 ? { lines: c.cards.slice(0, 3).map((x) => cutWords(line(x.text), 120)), count: n } : {}) },
  })).catch(() => ({ ok: false as const, reason: "failed" as const }));
  const reason = said ? (said.ok ? "cancelled" : said.reason) : "refused";
  return reason === "cancelled" ? null : { text: TAKE_REFUSED[reason], problem: reason === "refused" || reason === "failed" };
}

// ------------------------------------------------------------------ arriving

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const ID = /^[a-z0-9]{8,40}$/;
/** Whether these view params are such a hand-off at all, whatever is in it. */
export const hasCarry = (params: unknown): boolean => { const p = rec(params); return p !== null && CARRY_KEY in p; };

function readRules(v: unknown): VoteRules | undefined {
  const r = rec(v);
  return r && Number.isSafeInteger(r.votes) && (r.votes as number) >= 0 && (r.votes as number) <= MAX_BUDGET && typeof r.hidden === "boolean" ? { votes: r.votes as number, hidden: r.hidden } : undefined;
}

/** What came, read strictly and rebuilt key by key, so nothing else rides along. Null when it is stale or malformed: the plain list then shows. */
export function readCarry(params: unknown, now: number): Carry | null {
  const c = rec(rec(params)?.[CARRY_KEY]);
  if (!c || c.v !== CARRY_V || typeof c.id !== "string" || !ID.test(c.id)) return null;
  if (typeof c.at !== "number" || !Number.isFinite(c.at) || Math.abs(now - c.at) > HANDOFF_MAX_AGE_MS) return null;
  if ((c.carries !== "words" && c.carries !== "shape") || typeof c.title !== "string") return null;
  const kind = isKind(c.kind) ? c.kind : "brainstorm", place = rec(c.from)?.place;
  const shape = c.carries === "shape";
  const head = base({ title: shape ? defaultTitle(kind, now) : c.title, kind, place: !shape && typeof place === "string" ? line(place).slice(0, CARRY_LIMITS.place) : "" }, c.carries, c.id, c.at);
  if (shape) { const rules = readRules(c.rules); return { ...head, ...(rules ? { rules } : {}), ...(isShape(kind, c.lanes) ? { lanes: c.lanes.map((l) => ({ ...l })) } : {}), cards: [] }; }
  if (!Array.isArray(c.cards) || c.cards.length > CARRY_LIMITS.cards) return null;
  const cards: CarryCard[] = [];
  for (const x of c.cards) {
    const card = rec(x);
    if (!card || typeof card.text !== "string") return null;
    const text = cutWords(lines(card.text), CARRY_LIMITS.text);
    if (text) cards.push({ text, lane: laneIn(kind, card.lane), ...(isLabel(card.label) ? { label: card.label } : {}) });
  }
  return cards.length > 0 ? { ...head, cards } : null;
}

/** The lane a card goes to in a session of this kind, or one with these lanes: its own where there is one, else the first. */
export function laneIn(kind: Kind, lane: unknown, all: readonly Lane[] = LANES[kind]): string {
  return (all.find((l) => l.id === lane) ?? all[0])?.id ?? "";
}

/** The ticked cards as they are written there: by the person who adds them. */
export function carriedCards(cards: readonly CarryCard[], kind: Kind, by: Person, at: number, id: (c: CarryCard) => string = () => crypto.randomUUID(), lanes?: readonly Lane[]): { id: string; card: Card }[] {
  return cards.map((c, i) => ({ id: id(c), card: { t: "card", text: c.text, lane: laneIn(kind, c.lane, lanes), by, at: at + i, ...(c.label ? { label: c.label } : {}) } }));
}

/** "Ideas, Shortlist and Decided". */
const listed = (words: readonly string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** Which lanes and rules come with a shape, in one line. */
export function shapeWords(c: Pick<Carry, "kind" | "rules" | "lanes">): string {
  const lanes = `Comes with the lanes ${listed(shapeLanes(c.kind, c.lanes).map((l) => l.title))}, and no cards.`;
  if (!c.rules) return `${lanes} The voting rules could not be read, so people vote freely.`;
  if (c.rules.votes === FREE_VOTES.votes && !c.rules.hidden) return lanes;
  return `${lanes} ${budgetText(c.rules.votes)}${c.rules.hidden ? ", hidden until shown" : ""}.`;
}

/** Where it came from, and who will see what is added here. */
export function carrySeen(c: Pick<Carry, "carries" | "from">, scope: Pick<CollabScope, "kind" | "label">): string {
  const here = placeName(scope);
  return `${c.carries === "shape" ? "" : `From ${c.from.place || "a workspace on this device"}. `}${scope.kind === "personal" ? "What you add stays on this device." : `Everyone in ${here || "this workspace"} will see what you add.`}`;
}
