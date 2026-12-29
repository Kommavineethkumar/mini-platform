// What a team's rule says about the records an app made in Builder shares with its workspace (docs/design/team-rules.md): one is added or
// comes to say something, and the rule adds another or changes it. The app's own words stand in the rule, so it reads the same for
// somebody who does not have the app. A teammate's Mini wrote it, so each part is checked. Pure.
import { actor, type Actor } from "./discussionIndex";
import { oneLine } from "./oneLine";
import { linkTo } from "./recordLinks";
import type { LineWhen } from "./ruleAmounts";
import type { Says } from "./recordSays";
import { inDays } from "./ruleDays";

/** One table of a made app, by the names it had when the rule was written: "lead" in Pipeline. */
export interface RuleTable { app: { id: string; name: string }; table: string; one: string }
/** What the record that starts the rule says in this field. */
export interface FromField { from: string; words: string }
/** What a field is given: an option or some words, yes or no, a day counted from the day the rule runs, a person's name, or what the starting record says. */
export type RuleValue = string | boolean | { days: number } | { who: "who" | Actor } | FromField;
export interface FieldSet { field: string; /** "next contact" */ words: string; value: RuleValue }
export type RecordWhen = { on: "record"; is: "added" } & RuleTable | { on: "record"; is: "becomes"; field: string; words: string; value: string | boolean } & RuleTable;
export type RecordStep =
  /** Named after what the rule is about, or with these words before it. */
  | { do: "record"; title?: string; fields: FieldSet[] } & RuleTable
  | { do: "set" } & FieldSet & RuleTable;

export const FIELDS_MAX = 6;
export const RECORD_TITLE_MAX = 80;
export const RECORD_TEXT_MAX = 200;
const DAYS_MAX = 365;
const APP = /^[a-z0-9][a-z0-9.-]{2,99}$/i, TABLE = /^[a-z][a-z0-9_]{0,39}$/, FIELD = /^[A-Za-z]\w{0,39}$/;
/** What every record keeps of itself is not a rule's to set. */
const OWN: ReadonlySet<string> = new Set(["id", "createdAt", "updatedAt", "addedBy", "addedById", "demo"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function parseTable(v: Record<string, unknown>): RuleTable | null {
  const a = isObj(v.app) ? v.app : {}, one = oneLine(v.one, 40);
  // Mini's own apps keep no such tables.
  if (typeof a.id !== "string" || !APP.test(a.id) || /^dev\.mini\./i.test(a.id) || typeof v.table !== "string" || !TABLE.test(v.table) || !one) return null;
  return { app: { id: a.id, name: oneLine(a.name, 60) || "one app" }, table: v.table, one };
}
export const parseField = (v: Record<string, unknown>): { field: string; words: string } | null =>
  (typeof v.field === "string" && FIELD.test(v.field) && !OWN.has(v.field) ? { field: v.field, words: oneLine(v.words, 40) || v.field } : null);
const plain = (v: unknown): string | boolean | null => (typeof v === "boolean" ? v : oneLine(v, RECORD_TEXT_MAX) || null);
export function parseValue(v: unknown): RuleValue | null {
  if (!isObj(v)) return plain(v);
  if ("days" in v) return typeof v.days === "number" && Number.isInteger(v.days) && v.days >= 0 && v.days <= DAYS_MAX ? { days: v.days } : null;
  if ("from" in v) { const f = parseField({ field: v.from, words: v.words }); return f && { from: f.field, words: f.words }; }
  const who = v.who === "who" ? "who" as const : isObj(v.who) ? actor(v.who.id, v.who.name) : null;
  return who && { who };
}
function parseSet(v: unknown): FieldSet | null {
  const f = isObj(v) ? parseField(v) : null, value = isObj(v) ? parseValue(v.value) : null;
  return f && value !== null ? { ...f, value } : null;
}
export function parseRecordWhen(v: Record<string, unknown>): RecordWhen | null {
  const t = parseTable(v);
  if (!t || v.label != null) return null;
  if (v.is === "added") return { on: "record", ...t, is: "added" };
  const f = v.is === "becomes" ? parseField(v) : null, value = plain(v.value);
  return f && value !== null ? { on: "record", ...t, is: "becomes", ...f, value } : null;
}
export function parseRecordStep(v: Record<string, unknown>): RecordStep | null {
  const t = parseTable(v);
  if (!t) return null;
  if (v.do === "set") { const s = parseSet(v); return s && { do: "set", ...t, ...s }; }
  if (!Array.isArray(v.fields)) return null;
  const all = v.fields, fields = all.map(parseSet), title = oneLine(v.title, RECORD_TITLE_MAX);
  if (all.length > FIELDS_MAX || fields.some((f) => !f) || new Set(fields.map((f) => f?.field)).size < all.length) return null;
  return { do: "record", ...t, ...(title ? { title } : {}), fields: fields as FieldSet[] };
}
export const sameTable = (a: RuleTable, b: RuleTable): boolean => a.app.id === b.app.id && a.table === b.table;

// ---------------------------------------------------------------- in words

export const an = (word: string): string => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);
/** A choice that says how far something is: "a lead becomes Won" says it all, and "the source of a lead" does not. */
const HOW_FAR = /^(?:status|state|stage|progress|step|column)$/i;
/** A field in a sentence: "the stock", "its price", but “in stock”, which is no name of a thing. */
export const fieldWords = (words: string, whose: "the" | "its" = "the"): string => (/^(?:in|on|at|to|for|by|from|is|has|was|how|what|who|when|where|not)\b/i.test(words) ? `${whose === "its" ? "its " : ""}“${words}”` : `${whose} ${words}`);
export function recordWhenWords(w: RecordWhen): string {
  const it = `${an(w.one)} in ${w.app.name}`;
  if (w.is === "added") return `${an(w.one)} is added in ${w.app.name}`;
  if (typeof w.value === "boolean") return `“${w.words}” is ${w.value ? "ticked" : "unticked"} on ${it}`;
  return HOW_FAR.test(w.words) ? `${it} becomes ${w.value}` : `${fieldWords(w.words)} of ${it} becomes ${w.value}`;
}
export const valueWords = (v: RuleValue, who: string): string => (typeof v === "string" ? v : typeof v === "boolean" ? (v ? "yes" : "no") : "from" in v ? fieldWords(v.words, "its") : "days" in v ? inDays(v.days) : v.who === "who" ? who : v.who.name);
/** `mine`: the rule is about that record itself. `who`: whoever set it off, as the rule calls them. */
export function recordStepWords(s: RecordStep, mine: boolean, who: string): string {
  if (s.do === "record") return `add ${an(s.one)}${s.title ? ` “${s.title}”` : ""} in ${s.app.name}${s.fields.length ? ` (${s.fields.map((f) => `${f.words}: ${valueWords(f.value, who)}`).join(", ")})` : ""}`;
  const on = mine ? "" : ` of its ${s.one} in ${s.app.name}`;
  if (typeof s.value === "boolean") return `${s.value ? "tick" : "untick"} “${s.words}”${mine ? "" : ` on its ${s.one} in ${s.app.name}`}`;
  return `set ${mine ? "its" : "the"} ${s.words}${on} to ${valueWords(s.value, who)}`;
}
/** Everybody a step names in a record. */
export const recordPeople = (s: RecordStep): Actor[] => (s.do === "record" ? s.fields : [s]).flatMap((f) => (typeof f.value === "object" && "who" in f.value && f.value.who !== "who" ? [f.value.who] : []));
/** It gives a field what the starting record says, so there has to be one. */
export const takesFrom = (s: RecordStep): boolean => (s.do === "record" ? s.fields : [s]).some((f) => typeof f.value === "object" && "from" in f.value);
/** The step gives a field the name of whoever set the rule off. */
export const namesWhoever = (s: RecordStep): boolean => (s.do === "record" ? s.fields : [s]).some((f) => typeof f.value === "object" && "who" in f.value && f.value.who === "who");
export function withRecordPeople<T extends RecordStep>(s: T, who: (a: Actor) => Actor): T {
  const set = <F extends { value: RuleValue }>(f: F): F => (typeof f.value === "object" && "who" in f.value && f.value.who !== "who" ? { ...f, value: { who: who(f.value.who) } } : f);
  return s.do === "record" ? { ...s, fields: s.fields.map(set) } : set(s as T & FieldSet);
}

// ---------------------------------------------------------------- against the app as it is here

/** A shared table as this person's Mini has it (sdk/js/src/madeRecords.ts `MadeTable`). */
export interface TableHere { appId: string; app: string; table: string; one: string; many: string; title: string; fields: readonly { name: string; words: string; type: string; options?: readonly string[]; /** What a link leads to. */ to?: string; /** Only the app itself can say what stands there. */ fixed?: true }[]; required?: readonly string[]; /** The names its fields had before, and what its options were called. */ moved?: Readonly<Record<string, readonly string[]>>; says?: Says }
export const tableHere = (t: RuleTable, tables: readonly TableHere[]): TableHere | undefined => tables.find((x) => x.appId === t.app.id && x.table === t.table);
/** The link of a new record to the one that starts the rule, which it gets by itself: a note about a request belongs to that request. */
export function linkedByItself(t: TableHere, when: RuleTable | null, tables: readonly TableHere[]): string | undefined {
  const from = when && when.app.id === t.appId ? tableHere(when, tables) : undefined;
  return from && linkTo(t, from.one);
}
/** What a rule names in an app that is no longer in it. Null when it is all there, or the app itself is not. `when`: the record that starts it. */
export function missingRecord(r: RecordWhen | LineWhen | RecordStep, tables: readonly TableHere[], when: RuleTable | null = null): string | null {
  const t = tableHere(r, tables);
  if (!t) return null;
  const sets: { field: string; words: string; value: RuleValue }[] = "on" in r ? (r.is === "becomes" ? [r] : r.is === "added" ? [] : [{ ...r, value: "" }]) : r.do === "set" ? [r] : r.fields;
  for (const s of sets) {
    const f = t.fields.find((x) => x.name === s.field);
    if (!f || f.fixed) return `${t.app} no longer has “${s.words}” in its ${t.many}.`;
    if (typeof s.value === "object" && "from" in s.value) continue;
    if ("on" in r && r.is !== "becomes" && f.type !== "number") return `“${f.words}” in ${t.app} is no number any more.`;
    if (f.type === "choice" && !(typeof s.value === "string" && f.options?.includes(s.value))) return `${typeof s.value === "string" ? `“${s.value}”` : "What it says"} is no longer to choose for “${f.words}” in ${t.app}.`;
  }
  if ("do" in r && r.do === "record") {
    const own = linkedByItself(t, when, tables), left = (t.required ?? []).find((n) => n !== t.title && n !== own && !r.fields.some((f) => f.field === n));
    if (left) return `Every ${t.one} in ${t.app} needs “${t.fields.find((f) => f.name === left)?.words ?? left}”, and the rule does not give it.`;
  }
  return null;
}
/** The rule's own table with the names it has now. */
export function withTable<T extends RecordWhen | LineWhen | RecordStep>(r: T, tables: readonly TableHere[]): T {
  const t = tableHere(r, tables), words = (f: { field: string; words: string }) => t?.fields.find((x) => x.name === f.field)?.words ?? f.words;
  if (!t) return r;
  return { ...r, app: { id: r.app.id, name: t.app }, one: t.one, ...("field" in r ? { words: words(r) } : {}), ...("fields" in r ? { fields: r.fields.map((f) => ({ ...f, words: words(f) })) } : {}) };
}
