// What a record does by itself, in an app made in Builder: "When Stage becomes Won, Owner becomes Priya and Follow-up is in 3 days"
// (docs/design/builder-app-records.md, "What happens by itself"). The table's declaration says it once. It happens inside the same change
// as the stage, whoever makes that change: the person in the page, Mini's Agent through the worker, a job, or a change to several at once.
//
// What was there before is kept beside the record, so that anyone can see why a field changed and put it back. A rule never writes
// over what somebody typed in the same change, and what one rule sets starts no other rule. Pure.

/** What a field becomes. */
export type RuleValue =
  | { value: string | number | boolean | null }
  /** Whoever made the change, by name. Left alone where no name is known. */
  | { me: true }
  /** What another field of the record holds. */
  | { same: string }
  /** So long after the change, or after a date of the record (`of`; `n` below zero: before it). */
  | { day: { n: number; unit: "day" | "workday" | "week" | "month"; of?: string } };
export interface RuleSet {
  field: string;
  /** Only where nothing is filled in. */
  empty?: true;
  to: RuleValue;
}
export interface RecordRule {
  /** The choice or yesno field it goes by, and what that field becomes. */
  field: string;
  is: string | boolean;
  set: RuleSet[];
}
export interface RuleField {
  name: string;
  type: string;
  options?: readonly string[];
  /** Words a choice had before, and what they are now. */
  was?: Readonly<Record<string, string>>;
  required?: boolean;
  unique?: boolean;
  table?: string;
  kind?: string;
  /** It holds several files. */
  many?: boolean;
  works?: unknown;
  repeat?: unknown;
}

export const RULE_LIMITS = { rules: 20, sets: 8, text: 300 } as const;
const UNITS: Record<string, "day" | "workday" | "week" | "month"> = { day: "day", "working day": "workday", workday: "workday", weekday: "workday", week: "week", month: "month" };
const COUNT = String.raw`(\d{1,3}|an?|one)\s+(day|working day|workday|weekday|week|month|year)s?`;
const IN_RE = new RegExp(`^(?:in\\s+)?${COUNT}(?:\\s+(?:later|from now))?$`, "i");
const OF_RE = new RegExp(`^${COUNT}\\s+(before|after)\\s+([A-Za-z]\\w*)$`, "i");
const SAME_RE = /^same as\s+([A-Za-z]\w*)$/i;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const low = (s: string) => s.trim().toLowerCase();
const isDate = (f: RuleField | undefined) => f?.type === "date" || f?.type === "datetime";
const TEXTS = ["text", "long", "email", "url"];
const some = (n: string, unit: string) => {
  const many = /^\d/.test(n) ? Number(n) : 1;
  return low(unit) === "year" ? { n: many * 12, unit: "month" as const } : { n: many, unit: UNITS[low(unit)] ?? ("day" as const) };
};

/** One value as the declaration writes it, or what is wrong with it. */
function readValue(f: RuleField, given: unknown, field: (name: string) => RuleField | undefined): RuleValue | string {
  if (f.many) return "holds several files: leave it to people";
  const text = typeof given === "string" ? given.replace(/\s+/g, " ").trim() : null;
  if (given === null || text === "") return f.required || f.type === "choice" || f.type === "yesno" ? "must be given, so it cannot be emptied" : { value: f.type === "list" || TEXTS.includes(f.type) ? "" : null };
  if (f.unique) return "is unique, so a rule cannot give it a value";
  const copy = text === null ? null : SAME_RE.exec(text);
  if (copy) {
    const from = field(copy[1] as string);
    if (!from || from === f) return `is to be the same as "${copy[1]}", which is not another field of the table`;
    const fits = from.type === f.type ? (f.type === "link" ? from.table === f.table : f.type === "record" ? from.kind === f.kind : !["choice", "file"].includes(f.type)) : (isDate(from) && isDate(f)) || (["text", "long"].includes(f.type) && [...TEXTS, "choice"].includes(from.type));
    return fits ? { same: from.name } : `cannot be the same as "${from.name}", which is of another kind`;
  }
  if (isDate(f)) {
    if (text === null) return 'is a date: say "today", "in 3 days", "in 2 weeks", or "3 days before" and a date field';
    if (/^(?:today|now)$/i.test(text)) return { day: { n: 0, unit: "day" } };
    const after = IN_RE.exec(text);
    if (after) return { day: some(after[1] as string, after[2] as string) };
    const by = OF_RE.exec(text), of = by ? field(by[4] as string) : undefined;
    if (by && of && isDate(of)) { const d = some(by[1] as string, by[2] as string); return { day: { ...d, n: low(by[3] as string) === "before" ? -d.n : d.n, of: of.name } }; }
    return by ? `counts from "${by[4]}", which is not a date field of the table` : 'is a date: say "today", "in 3 days", "in 2 weeks", or "3 days before" and a date field';
  }
  if (f.type === "choice") {
    const word = f.options?.find((o) => low(o) === low(String(given))) ?? f.was?.[String(given).trim()];
    return word === undefined ? `cannot be "${String(given).slice(0, 60)}". It is one of ${(f.options ?? []).map((o) => `"${o}"`).join(", ")}` : { value: word };
  }
  if (f.type === "yesno") return typeof given === "boolean" ? { value: given } : /^(?:yes|true)$/i.test(text ?? "") ? { value: true } : /^(?:no|false)$/i.test(text ?? "") ? { value: false } : "is a yesno: say true or false";
  if (f.type === "number") { const n = typeof given === "number" ? given : text === null ? Number.NaN : Number(text); return Number.isFinite(n) ? { value: n } : "is a number"; }
  if (f.type !== "text" && f.type !== "long") return `is of the kind ${f.type}: a rule can only empty it, or say "same as" and another field`;
  if (typeof given !== "string" && typeof given !== "number") return "is text";
  if (f.type === "text" && low(String(given)) === "me") return { me: true };
  const said = String(given).trim();
  return said.length > RULE_LIMITS.text ? `is longer than ${RULE_LIMITS.text} letters` : { value: said };
}

/**
 * The rules of one table: `{ "stage: Won": { "owner": "Priya", "followUp": "in 3 days", "note?": "Send the contract" } }`. `hidden`: fields a
 * person took away by hand, whose part is passed over. `fixed`: fields that say when the next record comes (recordRepeat.ts).
 */
export function readRules(raw: unknown, table: string, fields: readonly RuleField[], hidden: ReadonlySet<string> = new Set(), fixed: readonly string[] = []): { rules: RecordRule[]; problems: string[] } {
  const rules: RecordRule[] = [], problems: string[] = [];
  if (raw === undefined || raw === null) return { rules, problems };
  const at = `"rules" of the table "${table}"`, how = 'Write {"stage: Won": {"followUp": "in 3 days"}}';
  if (!isObject(raw)) return { rules, problems: [`${at} must be one object. ${how}.`] };
  const field = (name: string) => fields.find((f) => f.name === name) ?? fields.find((f) => low(f.name) === low(name));
  const all = Object.entries(raw);
  if (all.length > RULE_LIMITS.rules) problems.push(`${at} has too many: at most ${RULE_LIMITS.rules}.`);
  for (const [key, given] of all.slice(0, RULE_LIMITS.rules)) {
    const cut = key.indexOf(":"), name = (cut < 0 ? key : key.slice(0, cut)).trim(), said = cut < 0 ? "" : key.slice(cut + 1).trim();
    const by = field(name), here = `${at}, "${key.slice(0, 80)}",`;
    if (!by || by.works || by.repeat || (by.type !== "choice" && by.type !== "yesno")) { problems.push(`${here} must start with a choice or yesno field of the table and what it becomes. ${how}.`); continue; }
    const is = by.type === "yesno" ? (/^(?:yes|true)$/i.test(said) ? true : /^(?:no|false)$/i.test(said) ? false : undefined) : (by.options?.find((o) => low(o) === low(said)) ?? by.was?.[said]);
    if (is === undefined) { problems.push(`${here} says what "${by.name}" never is. It is one of ${by.type === "yesno" ? '"yes", "no"' : (by.options ?? []).map((o) => `"${o}"`).join(", ")}.`); continue; }
    if (!isObject(given) || Object.keys(given).length === 0) { problems.push(`${here} must say which fields to set. ${how}.`); continue; }
    if (Object.keys(given).length > RULE_LIMITS.sets) problems.push(`${here} sets too many fields: at most ${RULE_LIMITS.sets}.`);
    const set: RuleSet[] = [];
    for (const [to, value] of Object.entries(given).slice(0, RULE_LIMITS.sets)) {
      const empty = to.endsWith("?"), f = field(empty ? to.slice(0, -1).trim() : to);
      if (!f || f.works) { problems.push(`${here} sets "${to.slice(0, 40)}", which is not a field that is kept in the table.`); continue; }
      if (f === by) { problems.push(`${here} sets the field it goes by. Set another one.`); continue; }
      if (f.repeat || fixed.includes(f.name)) { problems.push(`${here} sets "${f.name}", which says when the next one comes. Leave that to the person.`); continue; }
      if (set.some((s) => s.field === f.name)) { problems.push(`${here} sets "${f.name}" twice.`); continue; }
      const got = readValue(f, value, field);
      if (typeof got === "string") problems.push(`${here} cannot set "${f.name}": it ${got}.`);
      else if (![f.name, by.name, "same" in got ? got.same : "", "day" in got ? (got.day.of ?? "") : ""].some((n) => hidden.has(n))) set.push({ field: f.name, ...(empty ? { empty: true as const } : {}), to: got });
    }
    const had = rules.find((r) => r.field === by.name && r.is === is);
    if (had) problems.push(`${here} is there twice. Put both in one.`);
    else if (set.length > 0) rules.push({ field: by.name, is, set });
  }
  return { rules, problems };
}

/** The part of what a declaration says that still fits its fields, as it was written: what a word or a field that went away set is left out. */
export function fittingRules(raw: unknown, fields: readonly RuleField[], hidden: ReadonlySet<string> = new Set(), fixed: readonly string[] = []): Record<string, Record<string, unknown>> | undefined {
  if (!isObject(raw)) return undefined;
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, sets] of Object.entries(raw)) {
    const fits = Object.entries(isObject(sets) ? sets : {}).filter(([to, value]) => readRules({ [key]: { [to]: value } }, "", fields, hidden, fixed).problems.length === 0);
    if (fits.length > 0) out[key] = Object.fromEntries(fits);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** One value the way the declaration writes it: `readValue` of it is the same again. */
export function ruleText(v: RuleValue): string | number | boolean | null {
  if ("value" in v) return v.value;
  if ("me" in v) return "me";
  if ("same" in v) return `same as ${v.same}`;
  const { n, unit, of } = v.day, many = Math.abs(n), long = unit === "workday" ? "working day" : unit, words = `${many} ${long}${many === 1 ? "" : "s"}`;
  return of ? `${words} ${n < 0 ? "before" : "after"} ${of}` : n === 0 ? "today" : `in ${words}`;
}
/** The rules as the declaration writes them. */
export const rulesText = (rules: readonly RecordRule[]): Record<string, Record<string, string | number | boolean | null>> =>
  Object.fromEntries(rules.map((r) => [`${r.field}: ${r.is === true ? "yes" : r.is === false ? "no" : r.is}`, Object.fromEntries(r.set.map((s) => [s.field + (s.empty ? "?" : ""), ruleText(s.to)]))]));

/** What Mini keeps beside a record of what its rules did last, so that it can be told and put back. No field can be called this. */
export const ACTED = "_auto";
/** `is` was put in by a rule where `was` stood. */
export interface ActedSet { was: unknown; is: unknown }
export interface Acted {
  at: number;
  /** One for each field that became something: what it was and is, and what that set. Without anything set: only so that going back is known. */
  did: { field: string; from: unknown; is: unknown; set: Record<string, ActedSet> }[];
}

type Rec = Record<string, unknown>;
/** The rules at work, as one function that needs nothing around it: serialised into made apps with `toString()`. */
export function ruleTools() {
  const KEY = "_auto";
  /** A change taken back within this time (ms) is an Undo: what the rules did goes back too, and no rule starts. Later it is a change like any other. */
  const BACK = 60_000;
  /** What is longer than this is not kept twice, so no rule writes over it. */
  const LONG = 4000;
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const blank = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
  const two = (n: number) => String(n).padStart(2, "0");
  const actedOf = (r: Rec | null | undefined): Acted | null => {
    const a = r?.[KEY] as Acted | null | undefined;
    return a && typeof a === "object" && typeof a.at === "number" && Array.isArray(a.did) && a.did.every((d) => d && typeof d.field === "string" && d.set && typeof d.set === "object") ? a : null;
  };
  /** A day as it is written, or null when there is none to count from. `time`: the field keeps one. */
  const dayOf = (d: { n: number; unit: string; of?: string }, r: Rec, now: Date, time: boolean): string | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(d.of ? String(r[d.of] ?? "") : `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T${two(now.getHours())}:${two(now.getMinutes())}`);
    if (!m) return null;
    // Days are counted in UTC, where each has 24 hours.
    const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (d.unit === "month") {
      const day = at.getUTCDate();
      at.setUTCDate(1);
      at.setUTCMonth(at.getUTCMonth() + d.n);
      at.setUTCDate(Math.min(day, new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate()));
    } else if (d.unit === "workday") {
      for (let left = Math.abs(d.n); left > 0; ) {
        at.setUTCDate(at.getUTCDate() + Math.sign(d.n));
        if (at.getUTCDay() !== 0 && at.getUTCDay() !== 6) left--;
      }
    } else at.setUTCDate(at.getUTCDate() + d.n * (d.unit === "week" ? 7 : 1));
    return `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}${time ? `T${m[4] ?? "09:00"}` : ""}`;
  };
  const worth = (to: RuleValue, r: Rec, type: string | undefined, me: string, now: Date): unknown => {
    if ("value" in to) return type === "list" ? [] : to.value;
    if ("me" in to) return me || undefined;
    if ("day" in to) return dayOf(to.day, r, now, type === "datetime") ?? undefined;
    const v = r[to.same];
    if (blank(v)) return undefined;
    return type === "date" ? String(v).slice(0, 10) : type === "datetime" && String(v).length === 10 ? `${v}T09:00` : v;
  };

  /**
   * What the rules make of a change from `from` to `to`: `to` itself where they do nothing. `from` null: it was just added, and `given` says
   * what was filled in. Only what nobody touched in this change is set.
   */
  const act = <R extends Rec>(rules: readonly RecordRule[] | undefined, types: Record<string, string>, from: R | null, to: R, me = "", given: readonly string[] = [], now = new Date()): R => {
    if (!rules?.length) return to;
    const last = actedOf(from), out: Rec = { ...to }, did: Acted["did"] = [], fields = Array.from(new Set(rules.map((r) => r.field)));
    let back = false;
    for (const field of fields) {
      if (from && same(from[field], to[field])) continue;
      const before = last && now.getTime() - last.at < BACK ? last.did.find((d) => d.field === field && same(d.is, from?.[field]) && same(d.from, to[field])) : undefined;
      if (from && before) {
        back = true;
        for (const k of Object.keys(before.set)) if (same(to[k], from[k]) && same(from[k], before.set[k]?.is)) out[k] = before.set[k]?.was;
        continue;
      }
      const set: Record<string, ActedSet> = {}, rule = rules.find((r) => r.field === field && r.is === to[field]);
      for (const s of rule?.set ?? []) {
        const was = out[s.field];
        // Somebody filled it in with this very change, or another rule of it did.
        if (from ? !same(from[s.field], was) : given.includes(s.field) || (!blank(was) && types[s.field] !== "choice" && types[s.field] !== "yesno")) continue;
        if (s.empty && !blank(was)) continue;
        const is = worth(s.to, to, types[s.field], me, now);
        if (is === undefined || same(was, is) || (JSON.stringify(was) ?? "").length > LONG) continue;
        set[s.field] = { was: was ?? null, is };
        out[s.field] = is;
      }
      if (Object.keys(set).length > 0 || (from && rules.some((r) => r.field === field && r.is === from[field]))) did.push({ field, from: from ? (from[field] ?? null) : null, is: to[field], set });
    }
    if (did.length > 0) out[KEY] = { at: now.getTime(), did };
    else if (back) out[KEY] = null;
    else return to;
    return out as R;
  };

  /** The same change with no rule: something is put back. What is known of rules goes once any part of it is another. */
  const quiet = <R extends Rec>(from: Rec, to: R): R => {
    const last = actedOf(to);
    return last?.did.some((d) => [d.field, ...Object.keys(d.set)].some((k) => !same(from[k], to[k]))) ? { ...to, [KEY]: null } : to;
  };
  /** What a rule put in and nobody changed since: by what it came, and the fields. */
  const live = (r: Rec): { field: string; from: unknown; is: unknown; set: Record<string, ActedSet> }[] =>
    (actedOf(r)?.did ?? []).filter((d) => same(r[d.field], d.is)).flatMap((d) => {
      const set = Object.fromEntries(Object.entries(d.set).filter(([k, v]) => v && same(r[k], v.is)));
      return Object.keys(set).length > 0 ? [{ field: d.field, from: d.from, is: d.is, set }] : [];
    });
  /** The fields as they were before the rules: for Undo, which leaves the stage as it is. */
  const undo = (r: Rec): Rec => Object.assign({ [KEY]: null }, ...live(r).map((d) => Object.fromEntries(Object.entries(d.set).map(([k, v]) => [k, v.was]))));
  /** The record as it would be without what the rules did last: what the next one of a row starts from. */
  const plain = <R extends Rec>(r: R): R => (actedOf(r) ? ({ ...r, ...undo(r) } as R) : r);

  return { act, quiet, live, undo, plain };
}
export type RuleTools = ReturnType<typeof ruleTools>;
