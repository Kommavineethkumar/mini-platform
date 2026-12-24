// "When something happens in an app you made" (docs/design/recipes-made-apps.md): what a routine waits for in one table of such an
// app, kept on the routine as `record`, and the words for it. Looking whether it happened is recordLook.ts. Pure.
import { besideList, type MadeField, type MadeTable, type MadeType, an, appLine } from "./made";
import { type EventThing, type KnownEvent, RECORD } from "./events";
import type { Routine } from "./core";

/** How often a table is looked at, in minutes. */
export const LOOK_EVERY = 5;
/** More than this many at one look is an import or a big change, not something to run for one by one. */
export const MOST_AT_ONCE = 10;

export type RecordKind = "added" | "becomes" | "due";
export interface RecordStart extends Pick<MadeTable, "appId" | "app" | "table" | "one" | "many" | "title" | "list"> {
  kind: RecordKind;
  /** `becomes`: the choice or yes/no that changes. `due`: the date. */
  field?: string;
  /** `becomes`: what it becomes. A yes/no is "yes" or "no". */
  value?: string;
  /** `due`: how many days before the date. Below 0: after it. */
  days?: number;
  /** `due`: the time of day it is told at, "09:00". */
  at?: string;
  /** `due`: leaves out the ones where this field holds this ("stage" "Done"). */
  but?: { field: string; value: string };
  /** The fields a step can use, as they were when the routine was saved. */
  fields: { name: string; words: string; type: MadeType }[];
}

export const YES = "yes", NO = "no";
export const DAYS_BEFORE = [0, 1, 2, 3, 7, 14, -1] as const;
export const daysWords = (n: number): string => (n === 0 ? "On the day" : n === 7 ? "1 week before" : n === 14 ? "2 weeks before" : n < 0 ? `${-n} day${n === -1 ? "" : "s"} after` : `${n} day${n === 1 ? "" : "s"} before`);
export const canBecome = (t: MadeTable): MadeField[] => t.fields.filter((f) => f.type === "yesno" || (f.type === "choice" && !!f.options?.length));
export const canBeDue = (t: MadeTable): MadeField[] => t.fields.filter((f) => f.type === "date" || f.type === "datetime");
/** What a field can become, as it is kept and as it is read. */
export const valuesOf = (f: MadeField | undefined): { value: string; label: string }[] =>
  (f?.type === "yesno" ? [{ value: YES, label: "Yes" }, { value: NO, label: "No" }] : (f?.options ?? []).map((o) => ({ value: o, label: o })));

/** Words that say the thing is over: such a one is not told of when its day comes. */
const OVER = /^(?:done|won|lost|finished|closed|complete[d]?|published|cancel+ed|paid|returned|bought|hired|rejected|declined|approved|read|resolved|archived)$/i;
/** A date still to come, not the day something was done. */
export const AHEAD = /\b(?:due|next|until|by|goes|out|deadline|follow|again|renew\w*|expir\w*|remind\w*|starts?|ends?|back|birthday|visit|appointment|return|launch|when)\b/i;
/** Every choice of a field that says so: "Won" and "Lost". */
export const oversOf = (f: MadeField | undefined): string[] => (f?.options ?? []).filter((o) => OVER.test(o));
/** The one a person most likely waits for. */
const REACHED = /^(?:won|customer|client|sold|hired|done|finished|completed?|published|approved|paid|returned)$/i;
const OVER_FIELD = /^(?:done|paid|finished|closed|returned|bought|complete[d]?|archived)$/i;

/** A start in this table, filled in with what fits best. Null when the table has nothing for it. */
export function recordStart(t: MadeTable, kind: RecordKind): RecordStart | null {
  const base: RecordStart = { appId: t.appId, app: t.app, table: t.table, one: t.one, many: t.many, title: t.title, list: t.list, kind, fields: t.fields.map(({ name, words, type }) => ({ name, words, type })) };
  if (kind === "added") return base;
  const change = canBecome(t);
  if (kind === "becomes") {
    const f = change.find((x) => x.type === "choice") ?? change[0];
    if (!f) return null;
    return { ...base, field: f.name, value: f.type === "yesno" ? YES : f.options?.find((o) => REACHED.test(o)) ?? f.options?.[f.options.length - 1] ?? "" };
  }
  const dates = canBeDue(t), f = dates.find((x) => AHEAD.test(x.words)) ?? dates[0];
  if (!f) return null;
  const but = overIn(t, true);
  return { ...base, field: f.name, days: 0, at: "09:00", ...(but ? { but } : {}) };
}
/** No longer of today, though nothing was finished. */
const PAST = /^(?:past|former|old|inactive|not now|on hold|changed)$/i;
/** The choice or yes/no that says a record is over: "done", or a stage "Done". `past`: also one that is of the past. */
export function overIn(t: MadeTable, past = false): { field: string; value: string } | undefined {
  for (const f of canBecome(t)) {
    if (f.type === "yesno") { if (OVER_FIELD.test(f.words)) return { field: f.name, value: YES }; continue; }
    const last = [...(f.options ?? [])].reverse().find((o) => OVER.test(o) || (past && PAST.test(o)));
    if (last) return { field: f.name, value: last };
  }
  return undefined;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** What is wrong with it, in words, or null. `t`: the table as it is now. */
export function recordProblem(r: RecordStart, t: MadeTable | undefined): string | null {
  if (!t) return `${r.app} isn’t here, or no longer keeps ${r.many}. Pick something else to wait for.`;
  if (r.kind === "becomes") {
    const f = canBecome(t).find((x) => x.name === r.field);
    if (!f || !valuesOf(f).some((v) => v.value === r.value)) return `Choose what the ${r.one} becomes.`;
  }
  if (r.kind === "due") {
    if (!canBeDue(t).some((f) => f.name === r.field)) return "Choose which date.";
    if (!TIME.test(r.at ?? "")) return "Choose a time of day.";
    if (!Number.isInteger(r.days) || Math.abs(r.days ?? 0) > 60) return "Choose how many days before.";
  }
  return null;
}

/** A kept start read back: what does not fit its shape makes it null, so a look never acts on half of one. */
export function readRecordStart(v: unknown): RecordStart | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Partial<RecordStart>;
  const ok = (["appId", "app", "table", "one", "many", "title", "list"] as const).every((k) => typeof r[k] === "string" && r[k]) && Array.isArray(r.fields)
    && (r.kind === "added" || (r.kind === "becomes" && !!r.field && typeof r.value === "string") || (r.kind === "due" && !!r.field && typeof r.days === "number" && TIME.test(r.at ?? "")));
  return ok ? (r as RecordStart) : null;
}

/** Two starts that look at the same thing: what is already known of the table stays good. */
export const sameWatch = (a: RecordStart, b: RecordStart): boolean => a.list === b.list && a.kind === b.kind && a.field === b.field && a.value === b.value;

// ---------------------------------------------------------------- in words

const fieldWords = (r: RecordStart, name = r.field): string => r.fields.find((f) => f.name === name)?.words ?? "date";
const isYesNo = (r: RecordStart, name = r.field): boolean => r.fields.find((f) => f.name === name)?.type === "yesno";
const nearDay = (n: number): string => (n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n < 0 ? `${-n} days ago` : n === 7 ? "in a week" : n === 14 ? "in 2 weeks" : `in ${n} days`);
/** A date named by what happens on it: "goes out", "closes". "due" is said as "is due". */
const HAPPENS = /^(?:goes|comes|starts|ends|expires|returns|closes|renews|opens|leaves|arrives)\b/i;
const isDue = (words: string): boolean => /^due$/i.test(words);

/** After "When": "a customer is added", "a customer’s stage becomes “Won”". */
export function recordWhen(r: RecordStart): string {
  if (r.kind === "added") return `${an(r.one)} is added`;
  const its = `${an(r.one)}’s ${fieldWords(r)}`;
  if (r.kind === "becomes") return isYesNo(r) ? `${its} becomes ${r.value === YES ? "yes" : "no"}` : `${its} becomes “${appLine(r.value)}”`;
  const words = fieldWords(r), days = r.days ?? 0;
  if (isDue(words)) return `${an(r.one)} ${days < 0 ? "was" : "is"} due ${nearDay(days)}`;
  if (HAPPENS.test(words)) return days < 0 ? `the day ${an(r.one)} ${words} was ${nearDay(days)}` : `${an(r.one)} ${words} ${nearDay(days)}`;
  return `${its} ${days < 0 ? "was" : "is"} ${nearDay(days)}`;
}
/** The same once it has happened. */
export function recordPast(r: RecordStart): string {
  if (r.kind === "added") return `${an(r.one)} was added`;
  return recordWhen(r).replace(" becomes ", " became ").replace(/ is ((?:due )?(?:today|tomorrow|in ))/, " was $1");
}
/** One row in the list of things to wait for. */
export const recordLabel = (t: MadeTable, kind: RecordKind): string => {
  const s = recordStart(t, kind), a = an(t.one).replace(/^a/, "A");
  if (!s || kind === "added") return `${a} is added`;
  const words = fieldWords(s);
  if (kind === "due" && canBeDue(t).length === 1 && (isDue(words) || HAPPENS.test(words))) return isDue(words) ? `${a} is due` : `${a} ${words}`;
  return kind === "becomes" ? (canBecome(t).length === 1 ? `${a}’s ${fieldWords(s)} changes to…` : `${a} changes to…`) : canBeDue(t).length === 1 ? `${a}’s ${fieldWords(s)} comes` : `${a}’s day comes`;
};

/** The kinds of input each field can answer. */
const FITS: Partial<Record<MadeType, EventThing["types"]>> = { url: ["url", "text"] };

/** This start as an event like the others, so the same picker, the same quoting and the same refusals work for it (events.ts). */
export function recordEvent(r: RecordStart, may = true): KnownEvent {
  const things = [...r.fields.filter((f) => f.name === r.title), ...r.fields.filter((f) => f.name !== r.title)]
    .map((f): EventThing => ({ key: f.name, types: FITS[f.type] ?? ["text"], use: HAPPENS.test(f.words) ? `the day the ${r.one} ${f.words}` : `the ${r.one}’s ${isDue(f.words) ? "due date" : f.words}`, ...(f.type === "url" ? { max: 2048 } : {}) }));
  return {
    appId: r.appId, app: r.app, label: recordWhen(r).replace(/^a/, "A"), when: recordWhen(r), past: recordPast(r), things, cooldown: 0,
    // Recipes tells its own steps' changes from the person's (recordLook.ts), but not the ones an agent part makes.
    ...(may ? { causes: (["add", "update", "import", "change-shared"] as const).map((v) => besideList(r.list, v)) } : {}),
  };
}
/** What a routine waits for, as events.ts takes it. */
export const eventOf = (r: Partial<Pick<Routine, "triggerOnEvent" | "record">>): string | KnownEvent | undefined => {
  if (r.triggerOnEvent !== RECORD) return r.triggerOnEvent;
  const start = readRecordStart(r.record);
  return start ? recordEvent(start, false) : r.triggerOnEvent;
};
/** Why this recipe can’t run for this, or null: only an agent part that may change the same table could start it again and again. */
export function recordItself(r: RecordStart, recipe: { prompt: string }, may: (action: string) => boolean): string | null {
  return recipe.prompt.trim() && recordEvent(r).causes?.some(may) ? `The agent part of this recipe can change ${r.many} itself, so it could keep starting itself again. Untick that under “Actions it may use”, or pick something else to wait for.` : null;
}

/** One record as its fields are handed to a recipe: plain text for each. */
export function recordPayload(r: RecordStart, item: Readonly<Record<string, unknown>>): Record<string, string> {
  return Object.fromEntries(r.fields.map((f) => {
    const v = Object.hasOwn(item, f.type === "link" ? `${f.name}Name` : f.name) ? item[f.type === "link" ? `${f.name}Name` : f.name] : undefined;
    return [f.name, typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "number" ? String(v) : Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ").slice(0, 4000) : typeof v === "string" ? v.slice(0, 4000) : ""];
  }));
}
