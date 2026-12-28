// The apps a person made themselves (Builder), as Mini's own apps offer them: what each of their tables keeps, in the words of the app's
// own declaration. All of it is read from the host's list of actions, where an app made in Builder says
// `x-record` beside its list (apps/builder/src/core/app/records.ts `recordWords`). An app's words are text to show, nothing more:
// they are cut to one short line, and a table that does not say itself in the expected shape is not offered. Pure.
import { type RepeatPlan, readRepeatPlan } from "@mini/types/recordRepeat";
import { type RecordRule, readRules } from "@mini/types/recordRules";
import { readSays, type Says } from "@mini/types/recordSays";

/** `tabId`, `created_at`, `HTMLText` → its words, lower case. */
export function keyWords(key: string): string[] {
  return key.replace(/IDs(?=[A-Z_]|$)/g, "Ids").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.toLowerCase());
}

/** A field's name as words: "tabId" → "Tab ID", "created_at" → "Created at". */
export function keyLabel(key: string): string {
  const words = keyWords(key).map((w) => (w === "id" || w === "url" ? w.toUpperCase() : w === "ids" ? "IDs" : w));
  const s = words.join(" ") || key;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export { saysWho } from "./whoWords";

/** An action as the host lists it. */
export interface MadeAction { id: string; appId?: unknown; appName?: unknown; sideEffect?: unknown; input?: unknown; output?: unknown }
export type MadeType = "text" | "long" | "number" | "date" | "datetime" | "yesno" | "choice" | "link" | "email" | "url" | "list";
export interface MadeField { name: string; /** "next contact" */ words: string; type: MadeType; options?: string[]; /** What a link leads to, as its table calls one: "customer". */ to?: string; /** It holds a record of another app, and reads as its name: only the app itself can choose another. Or the app works it out. */ fixed?: true;
  /** What fits, as its app declared it: "1 to 5", "start or later". */ rule?: string; /** No two records have the same. */ unique?: true; /** What a new one starts with: "today", "Planned", "yes". */ start?: string }
export interface MadeTable {
  appId: string; app: string; table: string;
  /** "customer", "customers". */
  one: string; many: string;
  /** The field that names a record. */
  title: string;
  /** The action that lists them. */
  list: string;
  fields: MadeField[];
  /** The name of the app's team rooms (`<team>.t-<table>`), when it shares its records with the workspace. */
  team?: string;
  /** The fields a new record cannot be without. */
  required?: string[];
  /** What a record does by itself when it reaches a stage. */
  rules?: RecordRule[];
  /** How its records come back once they are finished. */
  repeats?: RepeatPlan;
  /** The names a field had before, the last one first; none for one that was of another kind too: only the app can tell what it holds. */
  moved?: Record<string, string[]>;
  /** What fits its fields, what a new one starts with, and what options were called before. */
  says?: Says;
}

const TYPES: ReadonlySet<string> = new Set(["text", "long", "number", "date", "datetime", "yesno", "choice", "link", "email", "url", "list"]);
const LIST = /^([a-z][\w-]*(?:\.[\w-]+)*)\.list\.v1$/;
const NAME = /^[A-Za-z]\w{0,39}$/;
/** How an app says what one of its links takes (apps/builder/src/core/app/records.ts `fieldSchema`). */
const LEADS_TO = /: the exact name of an? ([^:]{1,40}), or its id$/;
/** And what fits, what no two may share and what a new record starts with, in the same words. */
const RULE = /\(((?:at |not |up |more |less |from |between |over |under )?[\w.,:-]+(?: [\w.,:-]+){0,5})\)/g, RULES = /\b(?:to|and|or|than|least|most|before|after|over|under)\b/, ALONE = "no two may have the same", STARTS = /\(a new one starts with ([^()]{1,120})\)/;
const TEAM = /^[a-z0-9]{2,16}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** One short line of an app's own words. */
export const appLine = (v: unknown, max = 40): string =>
  (typeof v === "string" ? v.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069{}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\ud800-\udbff]$/, "") : "");
export const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
export const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const an = (word: string): string => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`);

/** "nextStep" is "next step"; "contactNext", as some apps write it, "next contact". */
const wordsOf = (name: string): string => lower(appLine(keyLabel(name))).replace(/^(\w+) next$/, "next $1");

/** What the add action says of a field beside its kind. */
function holds(take: unknown): Pick<MadeField, "rule" | "unique" | "start"> {
  const d = isRecord(take) && typeof take.description === "string" ? take.description.slice(0, 600) : "", rule = [...d.matchAll(RULE)].map((m) => m[1] ?? "").find((r) => r !== ALONE && RULES.test(r) && !r.startsWith("a new one")), start = STARTS.exec(d)?.[1]?.trim();
  return { ...(rule ? { rule } : {}), ...(d.includes(`(${ALONE})`) ? { unique: true } : {}), ...(start ? { start } : {}) };
}

/** Every table another app can start on or work with, by app name. */
export function madeTables(actions: readonly MadeAction[]): MadeTable[] {
  const out: MadeTable[] = [];
  const adds = new Map(actions.filter((a) => a.id.endsWith(".add.v1")).map((a) => [`${String(a.appId)} ${a.id}`, isRecord(a.input) ? a.input : {}]));
  for (const a of actions) {
    const m = LIST.exec(a.id), schema = a.output;
    if (!m?.[1] || typeof a.appId !== "string" || a.appId.startsWith("dev.mini.") || a.sideEffect !== "none" || !isRecord(schema)) continue;
    const said = schema["x-record"], props = isRecord(schema.properties) ? schema.properties : {};
    const items = isRecord(props.items) && isRecord(props.items.items) && isRecord(props.items.items.properties) ? props.items.items.properties : {};
    if (!isRecord(said) || !isRecord(said.fields) || !["createdAt", "updatedAt"].every((k) => isRecord(items[k]) && items[k].type === "integer")) continue;
    const one = lower(appLine(said.one)), many = lower(appLine(said.many)), title = appLine(said.title);
    const takes = isRecord(a.input) && isRecord(a.input.properties) ? a.input.properties : {};
    const add = adds.get(`${a.appId} ${besideList(a.id, "add")}`), given = isRecord(add?.properties) && Object.keys(add.properties).length ? add.properties : null;
    const fields = Object.entries(said.fields).flatMap(([name, type]): MadeField[] => {
      // a field with the name of a record's own time hides it, so such a table can't be watched
      if (!NAME.test(name) || typeof type !== "string" || !TYPES.has(type)) return [];
      const choices = type === "choice" && isRecord(takes[name]) && Array.isArray(takes[name].enum) ? takes[name].enum.filter((o): o is string => typeof o === "string").slice(0, 24) : undefined;
      const take = takes[name], to = type === "link" && isRecord(take) && typeof take.description === "string" ? lower(appLine(LEADS_TO.exec(take.description)?.[1])) : "";
      return [{ name, words: wordsOf(name), type: type as MadeType, ...(choices ? { options: choices } : {}), ...(to ? { to } : {}), ...((Array.isArray(said.elsewhere) && said.elsewhere.includes(name)) || (given && !(name in given)) ? { fixed: true } : {}), ...holds(given?.[name]) }];
    });
    if (!one || !many || !fields.some((f) => f.name === title) || fields.some((f) => f.name === "createdAt" || f.name === "updatedAt")) continue;
    const needs = (Array.isArray(add?.required) ? add.required as unknown[] : []).filter((n): n is string => fields.some((f) => f.name === n));
    const earlier = Object.entries(isRecord(said.moved) ? said.moved : {}).flatMap(([f, olds]) => (fields.some((x) => x.name === f) && Array.isArray(olds) ? [[f, olds.filter((o): o is string => typeof o === "string" && NAME.test(o)).slice(0, 8)] as const] : []));
    const repeats = readRepeatPlan(said.repeats, (n) => fields.some((f) => f.name === n));
    const says = readSays(said.says, fields);
    // One that no longer fits what this table keeps, or sets a kind of field that only the app knows, is passed over.
    const rules = readRules(said.rules, "", fields.filter((f) => !f.fixed)).rules;
    out.push({ appId: a.appId, app: appLine(a.appName) || upper(a.appId.split(".").pop() ?? a.appId), table: m[1].split(".").pop() ?? "", one, many, title, list: a.id, fields, ...(typeof said.team === "string" && TEAM.test(said.team) ? { team: said.team } : {}), ...(needs.length ? { required: needs } : {}), ...(earlier.length ? { moved: Object.fromEntries(earlier) } : {}), ...(repeats ? { repeats } : {}), ...(rules.length ? { rules } : {}), ...(says ? { says } : {}) });
  }
  return out.sort((a, b) => a.app.localeCompare(b.app));
}

/** The other actions of the same table: `customers.add.v1` from `customers.list.v1`. */
export const besideList = (list: string, verb: "add" | "update" | "import" | "change-shared" | "change-many-shared"): string => list.replace(/list\.v1$/, `${verb}.v1`);

/** The table a shared record's key is of. */
export const tableOf = (tables: readonly MadeTable[], appId: string, table: string): MadeTable | undefined => tables.find((t) => t.appId === appId && t.table === table);

/** A record that a teammate may have written, as its table says it: a field that is not of its kind reads as empty. */
export function recordName(t: MadeTable, value: unknown): string {
  return (isRecord(value) ? appLine(value[t.title], 120) : "") || `${upper(t.one)} without a name`;
}
/** What any record of a table is called, where not everyone may see which one: "A request". */
export const anyName = (t: Pick<MadeTable, "one">): string => `${/^[aeiou]/i.test(t.one) ? "An" : "A"} ${t.one}`;

const FITS: Partial<Record<MadeType, (v: unknown, f: MadeField) => boolean>> = {
  text: (v) => typeof v === "string" && v.length <= 500 && !/[\p{Cc}]/u.test(v),
  yesno: (v) => typeof v === "boolean",
  number: (v) => typeof v === "number" && Number.isFinite(v),
  date: (v) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v),
  datetime: (v) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d$/.test(v),
  choice: (v, f) => typeof v === "string" && !!f.options?.includes(v),
};
/** What may be set in a record from outside its app: fields the table has, each of its kind. Null when one is not. A record named by its
 *  long text, such as a note, takes one line there. */
export function changesFor(t: MadeTable, fields: unknown): Record<string, string | number | boolean> | null {
  if (!isRecord(fields)) return null;
  const all = Object.entries(fields), out: Record<string, string | number | boolean> = {};
  for (const [name, v] of all) {
    const f = t.fields.find((x) => x.name === name);
    if (!f || f.fixed || !FITS[f.type === "long" && name === t.title ? "text" : f.type]?.(v, f)) return null;
    out[name] = v as string | number | boolean;
  }
  return all.length && all.length <= 12 ? out : null;
}
