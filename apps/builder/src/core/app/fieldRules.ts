// What a list says of its fields beside their kinds: what fits ("checks": {"rating": "1 to 5"}) and what a new record starts with
// ("defaults": {"date": "today"}). Read here, kept in records.ts `recordTools` (`rules`, `start`), and shown beside the field while
// the person types (blocks.ts `fields`, openRecord.ts). Design: docs/design/builder-app-forms.md. Pure: no DOM, no Preact.
import type { FieldRule, FieldSays, RuleSide } from "@mini/types/recordSays";
import type { TableField } from "./records";

export type { FieldRule, RuleSide };
export interface FieldRules {
  /** As it was declared, for the Agent: "1 to 5". */
  said: string;
  all: FieldRule[];
}

const isDay = (f: TableField) => f.type === "date" || f.type === "datetime";
const isWords = (f: TableField) => f.type === "text" || f.type === "long";
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what must not be in the words said back
const tidy = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) : "");

/** What a rule may look like, for the model. */
const FORMS = 'one of "1 to 5", "0 or more", "100 or less", "more than 0", "less than 10"; for a date "today or later", "today or earlier", "after start", "start or later"; for text "3 to 20 characters"';

/** One rule, or what is wrong with it. */
function readRule(f: TableField, raw: unknown, fields: readonly TableField[]): FieldRules | string {
  const said = tidy(raw);
  const length = isWords(f) && /\s(?:characters|letters)\b/i.test(said);
  const words = said.replace(/\s(?:characters|letters)\b/i, "").trim();
  const side = (text: string): RuleSide | null => {
    const s = text.trim();
    if (length || f.type === "number") {
      const n = Number(s.replace(/,/g, ""));
      if (s && Number.isFinite(n)) return { number: n };
    }
    if (length) return null;
    if (isDay(f) && /^(?:today|now)$/i.test(s)) return { now: true };
    const other = fields.find((o) => o.name.toLowerCase() === s.toLowerCase() && o.name !== f.name && !o.works);
    return other && (f.type === "number" ? other.type === "number" : isDay(f) && isDay(other)) ? { field: other.name } : null;
  };
  const make = (...pairs: Array<[FieldRule["op"], string | undefined]>): FieldRule[] | null => {
    const out: FieldRule[] = [];
    for (const [op, text] of pairs) {
      const to = side(text ?? "");
      if (!to) return null;
      out.push({ op, to, ...(length ? { length: true as const } : {}) });
    }
    return out;
  };
  let all: FieldRule[] | null = null;
  if (f.type === "number" || isDay(f) || length) {
    const between = /^(?:from |between )?(\S+) (?:to|and) (\S+)$/i.exec(words);
    const or = /^(\S+) or (?:(more|later|after|above)|less|earlier|before|below)$/i.exec(words);
    const least = /^(?:(at least|not before)|at most|not after|up to) (\S+)$/i.exec(words);
    const more = /^(?:(more than|after|over)|less than|before|under) (\S+)$/i.exec(words);
    if (between) all = make([">=", between[1]], ["<=", between[2]]);
    else if (or) all = make([or[2] ? ">=" : "<=", or[1]]);
    else if (least) all = make([least[1] ? ">=" : "<=", least[2]]);
    else if (more) all = make([more[1] ? ">" : "<", more[2]]);
  }
  if (!all) return `"${tidy(raw)}" does not say what fits`;
  const [low, high] = all;
  if (low && high && "number" in low.to && "number" in high.to && low.to.number > high.to.number) return `"${said}" fits nothing`;
  return { said, all };
}

/** What a new record starts with, or what is wrong with it. */
function readStart(f: TableField, raw: unknown): { start: string | number | boolean } | string {
  if (f.works || f.type === "file") return `is ${f.works ? "worked out" : "a file"}, so it starts with nothing`;
  if (f.unique) return "is unique, so no two records can start with the same";
  if (f.type === "yesno") return typeof raw === "boolean" ? { start: raw } : 'is yesno: write true or false';
  if (f.type === "number") return raw === "last" || (typeof raw === "number" && Number.isFinite(raw)) ? { start: raw } : 'is a number: write one, or "last"';
  const s = tidy(raw);
  if (!s) return "has nothing to start with";
  if (s === "last") return { start: s };
  if (isDay(f)) return /^(?:today|now|in [1-9]\d{0,3} days?)$/.test(s) ? { start: s } : 'is a date: write "today", "in 7 days" or "last"';
  if (f.type === "choice") return f.options?.includes(s) ? { start: s } : `is a choice: write one of its words (${(f.options ?? []).join(", ")}) or "last"`;
  if (f.type === "link" || f.type === "record") return 'is another record: write "last"';
  return { start: s };
}

/** Gives the fields what "checks" and "defaults" of the table say; answers what is wrong, for the model. What does not fit is passed over. */
export function readRules(table: string, def: Record<string, unknown>, fields: readonly TableField[]): string[] {
  const out: string[] = [];
  for (const kind of ["checks", "defaults"] as const) {
    const said = def[kind];
    if (said === undefined) continue;
    if (typeof said !== "object" || said === null || Array.isArray(said)) {
      out.push(`"${kind}" of the table "${table}" must be an object: { "<field>": ${kind === "checks" ? '"1 to 5"' : '"today"'} }.`);
      continue;
    }
    for (const [name, raw] of Object.entries(said)) {
      const at = `"${kind}" of the table "${table}"`;
      const f = fields.find((x) => x.name === name);
      if (!f) {
        out.push(`${at} names "${tidy(name)}", which is not one of its fields.`);
        continue;
      }
      if (kind === "checks") {
        const got = readRule(f, raw, fields);
        if (typeof got === "string") out.push(`${at}, "${name}": ${got}. Write ${FORMS}. Anything else goes in the check of editor().`);
        else f.rules = got;
      } else {
        const got = readStart(f, raw);
        if (typeof got === "string") out.push(`${at}: "${name}" ${got}.`);
        else f.start = got.start;
      }
    }
  }
  return out;
}

/** A default that needs nobody there: the Agent, a job and Mini's search bar can leave the field out. */
export const startsItself = (f: TableField): boolean => f.start !== undefined && f.start !== "last" && !(f.type === "text" && f.start === "me");
/** Whether a record cannot be added without this field being given. */
export const mustGive = (f: TableField): boolean => f.required && f.type !== "choice" && f.type !== "yesno" && !startsItself(f);

/** "checks" and "defaults" of a table without what no longer fits its fields: a person changed those by hand (core/fieldsEdit.ts). */
export function fittingRules(def: { checks?: unknown; defaults?: unknown }, fields: readonly TableField[]): { checks?: Record<string, unknown>; defaults?: Record<string, unknown> } {
  const kept = (kind: "checks" | "defaults") => {
    const said = def[kind];
    if (typeof said !== "object" || said === null) return {};
    const good = Object.entries(said).filter(([name, raw]) => readRules("", { [kind]: { [name]: raw } }, fields.map((f) => ({ ...f }))).length === 0);
    return good.length ? { [kind]: Object.fromEntries(good) } : { [kind]: undefined };
  };
  return { ...kept("checks"), ...kept("defaults") };
}

/** What Mini's own window goes by when it adds or changes a shared record (sdk/types/recordSays.ts): "me" and "last" are known in the app alone. */
export function fieldSays(fields: readonly TableField[]): { says?: Record<string, FieldSays> } {
  const all = fields.flatMap((f): [string, FieldSays][] => {
    const one: FieldSays = { ...(f.rules ? { checks: f.rules.all } : {}), ...(f.start === undefined || f.start === "last" || f.start === "me" ? {} : { start: f.start }), ...(f.was ? { was: f.was } : {}) };
    return Object.keys(one).length ? [[f.name, one]] : [];
  });
  return all.length ? { says: Object.fromEntries(all) } : {};
}
