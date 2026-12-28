// What a team's rule does in one made app because of a record in another (docs/design/team-rules.md, "One made app reacts to another"): a sale
// is added, and the stock of what was sold goes down by as many. Pure: what such a step may say, which record it means, and the book that is
// kept of it, so that a number goes up or down once however many Minis hear of the sale, and follows it when the sale is corrected.
import type { Actor } from "./discussionIndex";
import { shortHash } from "./itemDiscussion";
import { parseSharedKey } from "./sharedItem";
import { an, fieldWords, parseField, parseTable, parseValue, type FromField, type RecordWhen, type RuleTable, type RuleValue, sameTable, tableHere, type TableHere, valueWords } from "./ruleRecords";
import { fieldFirst } from "./ruleRenamed";

/** The one record of the other app that is meant: its `field` says what the starting record says in `from`. `id`: the starting record is linked to it. */
export interface Match { field: string; words: string; from: string; fromWords: string }
/** By how much a number goes up or down: always the same, or by a number of the starting record. */
export type Amount = number | FromField;
export type OtherStep = { do: "other"; match: Match; field: string; words: string } & ({ how: "up" | "down"; by: Amount } | { how: "to"; value: RuleValue }) & RuleTable;
export type CountStep = Extract<OtherStep, { how: "up" | "down" }>;
/** A number that comes to a line starts a rule, once until it is back on the other side. */
export type LineWhen = { on: "record"; is: "under" | "over"; field: string; words: string; value: number } & RuleTable;

export const LINKED = "id";
export const AMOUNT_MAX = 1_000_000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= AMOUNT_MAX;
/** 0.1 and 0.2 make 0.3, as somebody adds them. */
export const plainNumber = (n: number): number => { const r = Number(n.toPrecision(12)); return Object.is(r, -0) ? 0 : r; };
const parseFrom = (v: unknown): FromField | null => { const f = isObj(v) ? parseField({ field: v.from, words: v.words }) : null; return f && { from: f.field, words: f.words }; };

export function parseLine(v: Record<string, unknown>): LineWhen | null {
  const t = parseTable(v), f = parseField(v);
  return t && f && (v.is === "under" || v.is === "over") && v.label == null && typeof v.value === "number" && Number.isFinite(v.value) && Math.abs(v.value) <= 1e12 ? { on: "record", ...t, is: v.is, ...f, value: v.value } : null;
}
export function parseOther(v: Record<string, unknown>): OtherStep | null {
  const t = parseTable(v), f = parseField(v), m = isObj(v.match) ? v.match : {};
  const at = m.field === LINKED ? { field: LINKED, words: "" } : parseField(m), from = parseField({ field: m.from, words: m.fromWords });
  if (!t || !f || !at || !from || (at.field === f.field && v.how !== "to")) return null;
  const base = { do: "other" as const, ...t, match: { ...at, from: from.field, fromWords: from.words }, ...f };
  if (v.how === "to") { const value = parseValue(v.value); return value === null ? null : { ...base, how: "to", value }; }
  if (v.how !== "up" && v.how !== "down") return null;
  const by = isAmount(v.by) ? v.by : parseFrom(v.by);
  return by === null ? null : { ...base, how: v.how, by };
}
/** Everybody it names, and the step with each of them as they are called now. */
export const otherPeople = (s: OtherStep): Actor[] => (s.how === "to" && typeof s.value === "object" && "who" in s.value && s.value.who !== "who" ? [s.value.who] : []);
export const withOtherPeople = (s: OtherStep, who: (a: Actor) => Actor): OtherStep => (s.how === "to" && typeof s.value === "object" && "who" in s.value && s.value.who !== "who" ? { ...s, value: { who: who(s.value.who) } } : s);
/** It changes a record of another table than the one that starts the rule. A number that came to its line changes no other, or two stocks could push each other with no end. */
export const otherFits = (when: RecordWhen | LineWhen, s: RuleTable): boolean => !sameTable(when, s) && !isLine(when);
export const isLine = (w: { is?: string }): w is LineWhen => w.is === "under" || w.is === "over";

// ---------------------------------------------------------------- in words

const amountWords = (a: Amount): string => (typeof a === "number" ? String(a) : fieldWords(a.words, "its"));
const which = (s: OtherStep): string => (s.match.field === LINKED ? `the ${s.one} it is linked to in ${s.app.name}` : s.match.words === s.match.fromWords ? `the ${s.one} in ${s.app.name} with the same ${s.match.words === s.one ? "name" : s.match.words}` : `the ${s.one} in ${s.app.name} whose ${s.match.words} is ${fieldWords(s.match.fromWords, "its")}`);
/** "take its quantity off the stock of the product in Stockroom whose name is its product" */
export const otherWords = (s: OtherStep, who: string): string => (s.how === "to"
  ? typeof s.value === "boolean" ? `${s.value ? "tick" : "untick"} “${s.words}” on ${which(s)}` : `set ${fieldWords(s.words)} of ${which(s)} to ${valueWords(s.value, who)}`
  : s.how === "up" ? `add ${amountWords(s.by)} to ${fieldWords(s.words)} of ${which(s)}` : `take ${amountWords(s.by)} off ${fieldWords(s.words)} of ${which(s)}`);
export const lineWords = (w: LineWhen): string => `${fieldWords(w.words)} of ${an(w.one)} in ${w.app.name} ${w.is === "under" ? `falls to ${w.value} or less` : `rises to ${w.value} or more`}`;
export const onLine = (w: LineWhen, v: unknown): boolean => typeof v === "number" && Number.isFinite(v) && (w.is === "under" ? v <= w.value : v >= w.value);

// ---------------------------------------------------------------- which record

/** What a field says, in words: one that holds a record of another app (`{ ref, name }`, docs/design/builder-app-record-links.md) says its name. */
export const inWords = (v: unknown): unknown => (isObj(v) ? v.name : v);
const refOf = (v: unknown): string => (isObj(v) && typeof v.ref === "string" ? v.ref : "");
/** As people write a name: “ blue  MUG” is “Blue mug”. */
export const asName = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v).normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase() : "");
export interface Row { id: string; seq: number; by: string; value: Record<string, unknown> }
/** The record of this table that was picked in the field it is matched by, or "". */
export const picked = (s: RuleTable & { match: Match }, from: Record<string, unknown>): string => { const ref = refOf(from[s.match.from]), at = `${s.app.id}/${s.table}/`; return ref.startsWith(at) ? ref.slice(at.length) : ""; };
/** The records meant. More than one is a question no rule answers: then none is changed. A link holds the record's id, or `app/table/id` from another app. */
export function meant<R extends Row>(rows: readonly R[], s: RuleTable & { match: Match }, from: Record<string, unknown>): R[] {
  const said = from[s.match.from];
  if (s.match.field === LINKED) return typeof said === "string" && said ? rows.filter((r) => r.id === said || said === `${s.app.id}/${s.table}/${r.id}`) : [];
  // It was picked from that very table: then it is that record, whatever it is called by now, and no other one of its name.
  const id = picked(s, from), name = asName(inWords(said));
  if (id) return rows.filter((r) => r.id === id);
  return name ? rows.filter((r) => asName(inWords(r.value[s.match.field])) === name) : [];
}
/** How much this record asks for now, up or down. Null: its number is not filled in. */
export function asked(s: CountStep, from: Record<string, unknown>): number | null {
  const n = typeof s.by === "number" ? s.by : from[s.by.from];
  return typeof n === "number" && Number.isFinite(n) ? plainNumber(s.how === "up" ? n : -n) : null;
}

// ---------------------------------------------------------------- the book

/**
 * One entry for each rule and starting record, in the other app's room `<team>.moves`: what is in the number because of it. `doing` is
 * written before the number and says how the number will read after it, so a Mini that was closed in between knows which of the two happened.
 */
export interface Move {
  rule: string;
  from: { app: string; key: string }; /** What the record said in the field it is matched by, in a short form, since whoever reads this room may not read that app: while it says the same, the record that was meant stays the one, whatever that is called now. */ said: string; field: string;
  /** The record it is in, or null while none is meant. */ to: string | null; n: number;
  /** `off`: taken back by a person, and left alone after that. */ state: "done" | "doing" | "off";
  /** While it is `doing`: what was in it before, the record as it stood, and what its number will be. */ was?: number; seq?: number; next?: number;
}
export interface Kept extends Move { id: string; seqOf: number; at: number; by: string }
export const movesRoom = (team: string): string => `${team}.moves`;
const MOVE = "m-";
/** What a step does, without the names it had when it was written. A step that was changed since is another one, and leaves what it did under its old words. */
const stepSign = (s: CountStep, t?: TableHere, src?: TableHere): string => (JSON.stringify([s.app.id, s.table, fieldFirst(t, s.field), s.how, typeof s.by === "number" ? s.by : fieldFirst(src, s.by.from), fieldFirst(t, s.match.field), fieldFirst(src, s.match.from)]));
/** `t` and `src`: the two tables as they are now, for the names their fields had before. */
export const moveId = (rule: string, s: CountStep, app: string, key: string, t?: TableHere, src?: TableHere): string => `${MOVE}${shortHash([rule, stepSign(s, t, src), app, key].join("\u0000"))}`;
/** What the starting record says in the field it is matched by. */
export const saidShort = (s: CountStep, from: Record<string, unknown>): string => shortHash(refOf(from[s.match.from]) || asName(inWords(from[s.match.from])));
export const moveValue = (m: Move): Record<string, unknown> => ({ v: 1, rule: m.rule, from: m.from, said: m.said, field: m.field, to: m.to, n: m.n, state: m.state, ...(m.state === "doing" ? { was: m.was, seq: m.seq, next: m.next } : {}) });
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const word = (v: unknown, max = 200): string => (typeof v === "string" && v.length <= max ? v : "");
export function parseMove(e: { id: string; value: unknown; seq: number; at: number; by: string }): Kept | null {
  const v = e.value, f = isObj(v) && isObj(v.from) ? v.from : {}, key = parseSharedKey(f.key);
  if (!e.id.startsWith(MOVE) || !isObj(v) || v.v !== 1 || !word(v.rule) || !word(f.app) || !key || !word(v.field) || !num(v.n)) return null;
  const doing = v.state === "doing" && num(v.was) && num(v.seq) && num(v.next) ? { was: v.was, seq: v.seq, next: v.next } : null;
  if (v.state === "doing" && !doing) return null;
  return { id: e.id, seqOf: e.seq, at: e.at, by: e.by, rule: word(v.rule), from: { app: word(f.app), key }, said: word(v.said), field: word(v.field), to: word(v.to) || null, n: v.n, state: v.state === "off" ? "off" : doing ? "doing" : "done", ...(doing ?? {}) };
}
/** Where a move that was left half done stands: the number was not reached, it was, or somebody has been at the record since and nobody can tell. */
export function halfDone(m: Kept, now: Row | undefined): "before" | "after" | "unsure" {
  if (!now) return "after";
  // The same number from somebody else may be another sale of as many.
  return now.seq === m.seq ? "before" : now.value[m.field] === m.next && now.by === m.by ? "after" : "unsure";
}
/** The next thing to do so that the number holds what the record asks for: first out of the record it no longer names, then into the one it does. Null when it does already. */
export function nextMove(have: { to: string | null; n: number }, want: { to: string | null; n: number }): { to: string; n: number; by: number } | null {
  if (have.to && have.n && have.to !== want.to) return { to: have.to, n: 0, by: plainNumber(-have.n) };
  const n = have.to === want.to ? have.n : 0;
  return want.to && n !== want.n ? { to: want.to, n: want.n, by: plainNumber(want.n - n) } : null;
}

/** A room holds 2,000. The oldest go first: what they did stays done, and a sale from back then no longer moves the stock when it is corrected. */
export const MOVES_MAX = 1800;
export const oldMoves = <E extends { id: string; at: number }>(entries: readonly E[]): E[] => (entries.length <= MOVES_MAX ? [] : [...entries].sort((a, b) => a.at - b.at).slice(0, Math.min(40, entries.length - MOVES_MAX)));

// ---------------------------------------------------------------- against the apps as they are here

/** What such a rule names that is no longer there, in the app it changes or in the one it starts with. */
export function missingOther(s: OtherStep, when: RuleTable, tables: readonly TableHere[]): string | null {
  const t = tableHere(s, tables), src = tableHere(when, tables), f = t?.fields.find((x) => x.name === s.field);
  const not = (at: TableHere, words: string) => `${at.app} no longer has “${words}” in its ${at.many}.`;
  if (t && (!f || f.fixed)) return not(t, s.words);
  if (t && f && s.how !== "to" && f.type !== "number") return `“${f.words}” in ${t.app} is no number any more.`;
  if (t && s.match.field !== LINKED && !t.fields.some((x) => x.name === s.match.field)) return not(t, s.match.words);
  if (f?.type === "choice" && s.how === "to" && typeof s.value === "string" && !f.options?.includes(s.value)) return `“${s.value}” is no longer to choose for “${f.words}” in ${t?.app}.`;
  if (src && !src.fields.some((x) => x.name === s.match.from)) return not(src, s.match.fromWords);
  const by = s.how === "to" ? s.value : s.by;
  return src && typeof by === "object" && "from" in by && !src.fields.some((x) => x.name === by.from) ? not(src, by.words) : null;
}
/** The step with the names its tables and fields have now. */
export function withOther(s: OtherStep, when: RuleTable, tables: readonly TableHere[]): OtherStep {
  const t = tableHere(s, tables), src = tableHere(when, tables);
  const now = (at: TableHere | undefined, field: string, words: string): string => at?.fields.find((x) => x.name === field)?.words ?? words;
  const from = <V>(v: V): V => (typeof v === "object" && v !== null && "from" in v && "words" in v ? { ...v, words: now(src, String(v.from), String(v.words)) } : v);
  const base = { ...s, ...(t ? { app: { id: s.app.id, name: t.app }, one: t.one } : {}), words: now(t, s.field, s.words), match: { ...s.match, words: now(t, s.match.field, s.match.words), fromWords: now(src, s.match.from, s.match.fromWords) } };
  return base.how === "to" ? { ...base, value: from(base.value) } : { ...base, by: from(base.by) };
}
