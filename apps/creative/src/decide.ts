// Weigh up a choice (Labs): ways for a group to decide together that are not voting. Voting counts heads; these show why.
//
// A session puts a question to two to six of its cards ("Which venue?"). Everyone can then, at the same time:
// - give reasons for and against each choice. Each choice hangs on a small balance that tips as reasons land, so the
//   room can feel which way it leans without reading every line, and a reason that matters a lot weighs double;
// - place each choice on an impact and effort square, by dragging it. Everyone places their own; the choice sits where the
//   group put it on average, and a soft halo around it is as wide as the group's disagreement. A wide halo is not hidden
//   in an average: the session says "People place X very differently. Talk about it before you decide."
// - read one quiet hint at a time that helps the group decide well: where people disagree, a choice nobody has said
//   anything against yet (a blind spot), or which choice is clearly ahead on reasons.
// Whoever started the question, or whoever runs the session, then decides. Deciding is a moment: the chosen card rises,
// a "Decided" stamp lands, and the session keeps a record of what was chosen, on which reasons, where it sat on the square
// and who weighed it. The record goes into the summary under "Decisions", and can be reopened.
//
// This is not voting (which the Voting menu and its own lab own): nobody's opinion is counted as a number of heads, and
// nothing here changes the cards or their lanes. Everything in this file is pure; DecideSpace.tsx draws it.
import type { Entry, Item, Person } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const DECIDE_SETTING = "labsDecide";
/** The lab is on only when the setting is exactly `true`. */
export function decideLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[DECIDE_SETTING] === true;
}

export const DECIDE_LIMITS = { question: 140, reason: 140, choice: 120, minChoices: 2, maxChoices: 6, id: 256 } as const;
/** How far a placement can go on each side of the square. Whole numbers only, so a stored spot is easy to check. */
export const SQUARE_MAX = 100;

/** One of the choices: a card of the session, and its words when the question was put, in case the card is deleted. */
export interface Choice { card: string; text: string }
/** Who decided, which choice, and when. */
export interface Decided { card: string; by: Person; at: number }
/** The question a session is weighing. `done` is null while it is open (a field edit cannot remove a key). */
export interface Decision { t: "decision"; q: string; choices: Choice[]; done: Decided | null; by: Person; at: number }
export type Side = "for" | "against";
/** One reason, for or against one choice. `big`: it matters a lot, and weighs double. */
export interface Reason { t: "reason"; d: string; card: string; side: Side; text: string; big: boolean; by: Person; at: number }
/** One person's place for one choice on the square: impact from low (0) to high (100), effort from low (0) to high (100). */
export interface Spot { t: "spot"; d: string; card: string; impact: number; effort: number; by: Person; at: number }
export type DecideItem = Decision | Reason | Spot;

/** Where each kind of entry lives: a question under `dc:`, a reason under `dr:`, one person's spot under `ds:`. */
export const decisionId = (key: string): string => `dc:${key}`;
export const reasonId = (d: string, key: string): string => `dr:${d}:${key}`;
export const spotId = (d: string, card: string, person: string): string => `ds:${d}:${card}:${person}`;
/** A new key for a question or a reason: the time and a little randomness, so two people adding at once never collide. */
export const newKey = (now: number, random: number): string => `${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, "0")}`;

// ---------------------------------------------------------------- validation

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isPerson = (x: unknown): x is Person => isRecord(x) && isText(x.id, 256) && isText(x.name, 120);
const isUnit = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= SQUARE_MAX;
const only = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));

const DECISION_KEYS = ["t", "q", "choices", "done", "by", "at"];
const REASON_KEYS = ["t", "d", "card", "side", "text", "big", "by", "at"];
const SPOT_KEYS = ["t", "d", "card", "impact", "effort", "by", "at"];

/** Whether a value is one of this file's kinds of entry. */
export const isDecideKind = (t: unknown): t is DecideItem["t"] => t === "decision" || t === "reason" || t === "spot";

/** Why a value cannot be stored as a question, a reason or a spot; null when it can. Only their own keys ride along. */
export function decideProblem(x: Record<string, unknown>): string | null {
  if (!isPerson(x.by) || !isTime(x.at)) return "This does not say who wrote it.";
  if (x.t === "decision") {
    if (!only(x, DECISION_KEYS)) return "The question cannot be read.";
    if (!isText(x.q, DECIDE_LIMITS.question)) return `Ask the question in up to ${DECIDE_LIMITS.question} characters.`;
    if (!Array.isArray(x.choices) || x.choices.length < DECIDE_LIMITS.minChoices || x.choices.length > DECIDE_LIMITS.maxChoices) {
      return `Choose between ${DECIDE_LIMITS.minChoices} and ${DECIDE_LIMITS.maxChoices} cards.`;
    }
    const seen = new Set<string>();
    for (const c of x.choices) {
      if (!isRecord(c) || !only(c, ["card", "text"]) || !isText(c.card, DECIDE_LIMITS.id) || !isText(c.text, DECIDE_LIMITS.choice) || seen.has(c.card)) return "One of the choices cannot be read.";
      seen.add(c.card);
    }
    if (x.done === null) return null;
    const d = x.done;
    if (!isRecord(d) || !only(d, ["card", "by", "at"]) || !isText(d.card, DECIDE_LIMITS.id) || !seen.has(d.card) || !isPerson(d.by) || !isTime(d.at)) return "The decision cannot be read.";
    return null;
  }
  if (!isText(x.d, DECIDE_LIMITS.id) || !isText(x.card, DECIDE_LIMITS.id)) return "This does not say which choice it is about.";
  if (x.t === "reason") {
    if (!only(x, REASON_KEYS) || (x.side !== "for" && x.side !== "against") || typeof x.big !== "boolean") return "The reason cannot be read.";
    return isText(x.text, DECIDE_LIMITS.reason) ? null : `Give the reason in up to ${DECIDE_LIMITS.reason} characters.`;
  }
  if (x.t === "spot") {
    if (!only(x, SPOT_KEYS)) return "The place on the square cannot be read.";
    return isUnit(x.impact) && isUnit(x.effort) ? null : "The place on the square cannot be read.";
  }
  return "This cannot be read.";
}

/** Each kind lives under its own ids, and those ids hold nothing else. A spot's id names its question, choice and person. */
export function decideIdProblem(id: string, value: unknown): string | null {
  const t = isRecord(value) ? value.t : undefined;
  const want = id.startsWith("dc:") ? "decision" : id.startsWith("dr:") ? "reason" : id.startsWith("ds:") ? "spot" : null;
  if (!isDecideKind(t)) return want ? "This place holds a choice being weighed." : null;
  if (want !== t) return "A choice being weighed has its own place in a session.";
  if (t === "spot") {
    const s = value as Spot;
    if (id !== spotId(s.d, s.card, s.by.id)) return "A place on the square is kept under its own question, choice and person.";
  }
  if (t === "reason" && !id.startsWith(`dr:${(value as Reason).d}:`)) return "A reason is kept under its own question.";
  return null;
}

// ---------------------------------------------------------------- reading a room

/** Every question in the session, oldest first. */
export function decisionsOf(entries: Iterable<Entry<Item>>): Entry<Decision>[] {
  const out: Entry<Decision>[] = [];
  for (const e of entries) if (e.value.t === "decision" && e.id.startsWith("dc:")) out.push(e as Entry<Decision>);
  return out.sort((a, b) => a.value.at - b.value.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The question the session shows: the newest one. */
export function currentDecision(entries: Iterable<Entry<Item>>): Entry<Decision> | null {
  const all = decisionsOf(entries);
  return all.at(-1) ?? null;
}

/** The four parts of the square, in plain words. */
export type Zone = "quick" | "bet" | "extra" | "skip";
export const ZONE_NAME: Record<Zone, string> = { quick: "Quick win", bet: "Big bet", extra: "Nice to have", skip: "Not worth it" };
/** The part of the square a place falls in. The middle line counts as the higher side for impact and the lower for effort. */
export function zoneOf(impact: number, effort: number): Zone {
  const high = impact >= SQUARE_MAX / 2, easy = effort < SQUARE_MAX / 2;
  return high ? (easy ? "quick" : "bet") : (easy ? "extra" : "skip");
}

export interface ReasonView { id: string; text: string; side: Side; big: boolean; by: Person; at: number; mine: boolean }
export interface SpotView { by: Person; impact: number; effort: number; mine: boolean }
export interface ChoiceView {
  card: string;
  /** The card's words now, or as they were when the question was put if the card has gone. */
  text: string;
  gone: boolean;
  /** Its place in the question, from 1: the number it carries on the square. */
  n: number;
  pros: ReasonView[];
  cons: ReasonView[];
  /** Weight for minus weight against; a reason that matters a lot weighs 2. */
  weight: number;
  /** How far its balance tips, from -1 (all against) to 1 (all for). */
  tilt: number;
  spots: SpotView[];
  mine: SpotView | null;
  /** Where the group put it on average; null until somebody places it. */
  center: { impact: number; effort: number } | null;
  /** How far apart people put it: the root of the mean squared distance from the average, on the 0 to 100 scale. */
  spread: number;
  zone: Zone | null;
}
export interface Hint { kind: "differ" | "blind" | "ahead"; card: string; text: string }
export interface DecisionView {
  id: string;
  d: Decision;
  choices: ChoiceView[];
  /** Everyone who gave a reason or placed a choice, in the order they first did. */
  people: string[];
  reasons: number;
  hint: Hint | null;
}

/** Above this spread (on the 0 to 100 scale), people place a choice differently enough to talk about it. */
export const DIFFER_SPREAD = 22;
/** How much weight it takes for a balance to tip all the way. */
export const FULL_TILT = 6;

/** The question as everyone reads it: each choice with its reasons and places. `text` gives a card's words now. */
export function viewOf(entries: Iterable<Entry<Item>>, id: string, me: string, text: (card: string) => string | undefined): DecisionView | null {
  let d: Decision | null = null;
  const reasons: Entry<Reason>[] = [];
  const spots: Spot[] = [];
  for (const e of entries) {
    const v = e.value;
    if (e.id === id && v.t === "decision") d = v;
    else if (v.t === "reason" && e.id.startsWith(`dr:${id}:`)) reasons.push(e as Entry<Reason>);
    else if (v.t === "spot" && v.d === id) spots.push(v);
  }
  if (!d) return null;
  const firsts = new Map<string, { name: string; at: number }>();
  const met = (p: Person, at: number) => { const f = firsts.get(p.id); if (!f || at < f.at) firsts.set(p.id, { name: p.name, at }); };
  const choices = d.choices.map((c, i): ChoiceView => {
    const now = text(c.card);
    return { card: c.card, text: now ?? c.text, gone: now === undefined, n: i + 1, pros: [], cons: [], weight: 0, tilt: 0, spots: [], mine: null, center: null, spread: 0, zone: null };
  });
  const byCard = new Map(choices.map((c) => [c.card, c] as const));
  reasons.sort((a, b) => a.value.at - b.value.at || (a.id < b.id ? -1 : 1));
  for (const { id: rid, value: r } of reasons) {
    const c = byCard.get(r.card);
    if (!c) continue;
    const view: ReasonView = { id: rid, text: r.text, side: r.side, big: r.big, by: r.by, at: r.at, mine: r.by.id === me };
    (r.side === "for" ? c.pros : c.cons).push(view);
    c.weight += (r.side === "for" ? 1 : -1) * (r.big ? 2 : 1);
    met(r.by, r.at);
  }
  for (const s of spots) {
    const c = byCard.get(s.card);
    if (!c) continue;
    const view: SpotView = { by: s.by, impact: s.impact, effort: s.effort, mine: s.by.id === me };
    c.spots.push(view);
    if (view.mine) c.mine = view;
    met(s.by, s.at);
  }
  for (const c of choices) {
    c.tilt = Math.max(-1, Math.min(1, c.weight / FULL_TILT));
    if (c.spots.length === 0) continue;
    c.spots.sort((a, b) => (a.by.id < b.by.id ? -1 : a.by.id > b.by.id ? 1 : 0));
    const impact = c.spots.reduce((s, p) => s + p.impact, 0) / c.spots.length;
    const effort = c.spots.reduce((s, p) => s + p.effort, 0) / c.spots.length;
    c.center = { impact, effort };
    c.spread = Math.sqrt(c.spots.reduce((s, p) => s + (p.impact - impact) ** 2 + (p.effort - effort) ** 2, 0) / c.spots.length);
    c.zone = zoneOf(impact, effort);
  }
  const people = [...firsts.values()].sort((a, b) => a.at - b.at).map((f) => f.name);
  const view: DecisionView = { id, d, choices, people, reasons: reasons.length, hint: null };
  view.hint = hintOf(view);
  return view;
}

const quoted = (t: string): string => `“${oneLine(t, 48)}”`;
/** Text on one line, cut with an ellipsis past `max` characters. */
export function oneLine(t: string, max: number): string {
  const s = t.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * The one hint worth saying now, or null. Disagreement comes first (it is the thing an average hides), then a blind spot
 * (a choice people only argue for while the others have been questioned), then a choice clearly ahead on reasons.
 * Nothing is said once the question is decided.
 */
export function hintOf(v: Pick<DecisionView, "d" | "choices" | "reasons">): Hint | null {
  if (v.d.done) return null;
  const differ = v.choices.filter((c) => c.spots.length >= 2 && c.spread >= DIFFER_SPREAD).sort((a, b) => b.spread - a.spread)[0];
  if (differ) return { kind: "differ", card: differ.card, text: `People place ${quoted(differ.text)} very differently. Talk about it before you decide.` };
  const questioned = v.choices.some((c) => c.cons.length > 0);
  const blind = v.choices.find((c) => c.pros.length >= 2 && c.cons.length === 0);
  if (blind && questioned) return { kind: "blind", card: blind.card, text: `Nobody has said what could go wrong with ${quoted(blind.text)} yet.` };
  if (v.reasons >= 4) {
    const ranked = [...v.choices].sort((a, b) => b.weight - a.weight);
    const [top, next] = ranked;
    if (top && next && top.weight > 0 && top.weight - next.weight >= 3) return { kind: "ahead", card: top.card, text: `${quoted(top.text)} is ahead on reasons.` };
  }
  return null;
}

// ---------------------------------------------------------------- words

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** How a choice's balance reads in words: "Leans for · 4 to 1", "Even · 2 to 2", "No reasons yet". */
export function leanText(c: Pick<ChoiceView, "pros" | "cons" | "weight">): string {
  if (c.pros.length === 0 && c.cons.length === 0) return "No reasons yet";
  const counts = `${c.pros.length} for, ${c.cons.length} against`;
  if (c.weight === 0) return `Even · ${counts}`;
  return `${c.weight > 0 ? "Leans for" : "Leans against"} · ${counts}`;
}

/** Where a choice sits on the square in words, for its marker and its row: "Quick win · placed by 3 · people agree". */
export function spotText(c: Pick<ChoiceView, "spots" | "zone" | "spread">): string {
  if (!c.zone) return "Not placed yet";
  const agree = c.spots.length < 2 ? "" : c.spread >= DIFFER_SPREAD ? " · people differ" : " · people agree";
  return `${ZONE_NAME[c.zone]} · placed by ${c.spots.length}${agree}`;
}

/** One place on the square in words, for the keyboard and a screen reader. */
export function placeText(impact: number, effort: number): string {
  const level = (n: number) => (n >= 67 ? "high" : n >= 34 ? "medium" : "low");
  return `${level(impact)} impact, ${level(effort)} effort: ${ZONE_NAME[zoneOf(impact, effort)]}`;
}

/** The people who weighed a question, in words: "Ana", "Ana and Ben", "Ana, Ben and 3 others". */
export function namesText(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${plural(names.length - 2, "other")}`;
}

/** The line under a decided choice: its reasons, its place and who weighed it. */
export function recordText(v: DecisionView): string {
  const done = v.d.done;
  const c = done ? v.choices.find((x) => x.card === done.card) : undefined;
  if (!c) return "";
  const parts: string[] = [];
  if (c.pros.length + c.cons.length > 0) parts.push(`${c.pros.length} for, ${c.cons.length} against`);
  if (c.zone) parts.push(ZONE_NAME[c.zone]);
  if (v.people.length > 0) parts.push(`weighed by ${namesText(v.people)}`);
  return parts.join(" · ");
}

/** What the session hears when a question is decided. */
export const decidedSaid = (v: DecisionView): string => {
  const c = v.choices.find((x) => x.card === v.d.done?.card);
  return c ? `Decided: ${oneLine(c.text, 80)}.` : "";
};

/**
 * The summary's "Decisions" section, after the lanes: each question with what was chosen and why, or that it is still
 * open. Empty when the session weighed nothing.
 */
export function decisionsText(entries: readonly Entry<Item>[], text: (card: string) => string | undefined): string {
  const all = decisionsOf(entries);
  if (all.length === 0) return "";
  const out = ["", "## Decisions", ""];
  for (const e of all) {
    const v = viewOf(entries, e.id, "", text);
    if (!v) continue;
    const q = oneLine(v.d.q, DECIDE_LIMITS.question);
    const c = v.d.done ? v.choices.find((x) => x.card === v.d.done?.card) : undefined;
    if (!c) { out.push(`- ${q} Still open.`); continue; }
    const why = recordText(v);
    out.push(`- ${q} Decided: ${oneLine(c.text, DECIDE_LIMITS.choice)}${why ? ` (${why})` : ""}.`);
    for (const r of [...c.pros].sort((a, b) => Number(b.big) - Number(a.big)).slice(0, 3)) out.push(`  - For: ${oneLine(r.text, DECIDE_LIMITS.reason)}`);
    for (const r of [...c.cons].sort((a, b) => Number(b.big) - Number(a.big)).slice(0, 3)) out.push(`  - Against: ${oneLine(r.text, DECIDE_LIMITS.reason)}`);
  }
  return `${out.join("\n")}\n`;
}

/** A new question about `choices`, put now. */
export function newDecision(q: string, choices: readonly Choice[], by: Person, now: number): Decision {
  return {
    t: "decision",
    q: oneLine(q, DECIDE_LIMITS.question) || DEFAULT_QUESTION,
    choices: choices.slice(0, DECIDE_LIMITS.maxChoices).map((c) => ({ card: c.card, text: oneLine(c.text, DECIDE_LIMITS.choice) || "A card" })),
    done: null,
    by,
    at: now,
  };
}
/** The question when nobody wrote one. */
export const DEFAULT_QUESTION = "Which one should we go with?";

/** Whether this person may decide or reopen: whoever put the question, or whoever runs the session. */
export const canDecide = (d: Decision, me: string, runs: boolean): boolean => runs || d.by.id === me;

/** A place on the square moved by a key: arrows by 5, with Shift by 20, kept inside the square. */
export function nudge(at: { impact: number; effort: number }, key: string, big: boolean): { impact: number; effort: number } | null {
  const step = big ? 20 : 5;
  const clamp = (n: number) => Math.max(0, Math.min(SQUARE_MAX, Math.round(n)));
  if (key === "ArrowUp") return { impact: clamp(at.impact + step), effort: at.effort };
  if (key === "ArrowDown") return { impact: clamp(at.impact - step), effort: at.effort };
  if (key === "ArrowRight") return { impact: at.impact, effort: clamp(at.effort + step) };
  if (key === "ArrowLeft") return { impact: at.impact, effort: clamp(at.effort - step) };
  return null;
}

/** A pointer position over the square (0 to 1 across and down) as a place: effort grows to the right, impact upwards. */
export function placeAt(x: number, y: number): { impact: number; effort: number } {
  const clamp = (n: number) => Math.max(0, Math.min(SQUARE_MAX, Math.round(n * SQUARE_MAX)));
  return { impact: clamp(1 - y), effort: clamp(x) };
}
