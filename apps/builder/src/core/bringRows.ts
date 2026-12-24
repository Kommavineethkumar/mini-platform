// Bring in your rows (docs/design/cross-app-flow.md, "Make an app from this"): the rows of the table an app was made from, put into
// the app's own data. This is the thinking of it: which list of the app they fit, which column fills which field, what each value
// becomes, and which rows came in before. No model, no host calls, no DOM.
//
// The rows go in through the actions Mini gives every list of a made app (app/records.ts `recordActionIds`), so only into the app as
// it is in this Mini: the preview keeps nothing, and nothing of a row is ever in the app's page, a version or a package.
import { fieldSchema, RECORD_LIMITS, recordActionIds, type TableField, type TableSpec } from "./app/records";

/**
 * A table file as it is read (`Sheet` of @mini/tables, core/readRows.ts): `key` is what a cell comes to in its column, 1 or 0 for yes
 * and no. `date` (ms, its clock read as UTC) and `number` read one cell, also where the column as a whole holds words.
 */
export interface SourceRows {
  readonly columns: readonly { readonly name: string; readonly kind: "text" | "number" | "date" | "yesno" }[];
  readonly rows: number;
  text(row: number, col: number): string;
  key(row: number, col: number): number | null;
  date(row: number, col: number): number | null;
  number(row: number, col: number): number | null;
}

/** An action as `GET /api/v1/actions` lists it. */
export interface ListedAction { id: string; input?: unknown }

/** Rows that come in with one press. Each is a call to the app, so more of them would be a long wait. */
export const AT_ONCE = 500;

// ------------------------------------------------------------------ the app's lists

const wordsOf = (name: string): string[] => name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2").toLowerCase().replace(/\be-mail/g, "email").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const keyOf = (name: string): string => wordsOf(name).join("");
/** A field as a person reads it: "followUp" is "Follow up". */
export const fieldLabel = (name: string): string => { const s = name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim(); return s.charAt(0).toUpperCase() + s.slice(1); };

/** A field that has to be given, or the record is refused (records.ts `make`). */
const needed = (f: TableField): boolean => f.required && f.type !== "choice" && f.type !== "yesno";
/** A file is picked in the app. A link names a record of another list, which a column of words may not have. */
const settable = (f: TableField): boolean => f.type !== "file" && f.type !== "link";

export const idsOf = (ns: string, t: TableSpec) => recordActionIds(ns, t.name);

/** Mini's list of actions may give the keys of a schema in another order. */
const sameField = (a: unknown, b: Record<string, unknown>): boolean => {
  const o = a as Record<string, unknown> | null | undefined;
  return typeof o === "object" && o !== null && o.type === b.type && o.description === b.description && JSON.stringify(o.enum) === JSON.stringify(b.enum);
};

/**
 * The lists of the app that rows can go into, with the fields the app in this Mini has: the version on screen may have more by now,
 * and what the installed one does not know it refuses.
 */
export function openLists(tables: readonly TableSpec[], ns: string, actions: readonly ListedAction[]): TableSpec[] {
  return tables.flatMap((t) => {
    const input = actions.find((a) => a.id === recordActionIds(ns, t.name).add)?.input as { properties?: Record<string, unknown>; required?: unknown } | undefined;
    if (!input?.properties) return [];
    const has = input.properties, must = Array.isArray(input.required) ? input.required : [];
    const fields = t.fields.filter((f) => f.type !== "file" && sameField(has[f.name], fieldSchema(tables, f))).map((f) => ({ ...f, required: f.type === "choice" || f.type === "yesno" ? f.required : must.includes(f.name) }));
    // Something the installed app insists on that is not known here cannot be given.
    return must.every((m) => fields.some((f) => f.name === m)) ? [{ ...t, fields }] : [];
  });
}

// ------------------------------------------------------------------ one value

const YES = /^(?:yes|y|true|1|on|x|✓|✔|☑)$/i, NO = /^(?:no|n|false|0|off|✗|✘|☐)$/i;
const EMAIL = /^[^\s@]+@[^\s@]+$/, WEB = /^https?:\/\/\S+$/i, BARE_WEB = /^(?:www\.\S+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?)$/i;
const two = (n: number) => String(n).padStart(2, "0");

/** What a field keeps of a cell. Undefined: the cell says something the field cannot hold. */
type Kept = { value: unknown; cut?: true } | undefined;
const cutTo = (s: string, max: number): Kept => (s.length > max ? { value: s.slice(0, max).trimEnd(), cut: true } : { value: s });

/** The cell in `row` and `col`, which is not empty, as `f` keeps it. */
export function convert(f: TableField, src: SourceRows, row: number, col: number): Kept {
  const s = src.text(row, col).trim();
  switch (f.type) {
    case "number": {
      const n = src.number(row, col);
      return n === null ? undefined : { value: n };
    }
    case "date":
    case "datetime": {
      const key = src.date(row, col);
      // A time worked out from a workbook's share of a day can be a moment short of its minute.
      const at = key === null ? null : new Date(Math.round(key / 1000) * 1000), year = at?.getUTCFullYear() ?? 0;
      if (!at || year < 1000 || year > 9999) return undefined;
      const day = `${year}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
      return { value: f.type === "date" ? day : `${day}T${two(at.getUTCHours())}:${two(at.getUTCMinutes())}` };
    }
    case "yesno":
      return YES.test(s) ? { value: true } : NO.test(s) ? { value: false } : undefined;
    case "choice": {
      const option = f.options?.find((o) => o.trim().toLowerCase() === s.toLowerCase()) ?? f.options?.find((o) => keyOf(o) !== "" && keyOf(o) === keyOf(s));
      return option === undefined ? undefined : { value: option };
    }
    case "email": {
      const address = s.replace(/^mailto:/i, "");
      return EMAIL.test(address) && address.length <= 254 ? { value: address } : undefined;
    }
    case "url":
      if (s.length > RECORD_LIMITS.text) return undefined;
      return WEB.test(s) ? { value: s } : BARE_WEB.test(s) ? { value: `https://${s}` } : undefined;
    case "list": {
      const items = s.split(/[,;\n]/).map((i) => i.trim()).filter(Boolean);
      const fits = items.slice(0, RECORD_LIMITS.list).map((i) => i.slice(0, RECORD_LIMITS.text));
      return items.length ? { value: fits, ...(items.length > fits.length || items.some((i) => i.length > RECORD_LIMITS.text) ? { cut: true as const } : {}) } : undefined;
    }
    case "long":
      return cutTo(s, RECORD_LIMITS.long);
    case "text":
      return cutTo(s.replace(/\s+/g, " "), RECORD_LIMITS.text);
    default:
      return undefined;
  }
}

// ------------------------------------------------------------------ which column fills which field

/** Field name → the number of its column. A field that is not in it stays empty. */
export type Match = Readonly<Record<string, number>>;

/** Cells looked at to tell what a column holds. */
const LOOK = 60;
/** The share of a column's filled cells that `f` can keep. */
function fits(src: SourceRows, col: number, f: TableField): number {
  let filled = 0, kept = 0;
  for (let r = 0; r < src.rows && filled < LOOK; r++) {
    if (!src.text(r, col).trim()) continue;
    filled++;
    if (convert(f, src, r, col)) kept++;
  }
  return filled ? kept / filled : 0;
}

/** By name, whatever the case, the spaces and the marks; then by the words of the name; then by what a column holds. `sure`: those by name. */
export function matchColumns(t: TableSpec, src: SourceRows): { match: Match; sure: number } {
  const match: Record<string, number> = {}, used = new Set<number>();
  const fields = t.fields.filter(settable), cols = src.columns.map((c, i) => ({ i, key: keyOf(c.name), words: wordsOf(c.name) }));
  const take = (f: TableField, i: number) => { match[f.name] = i; used.add(i); };
  const openFields = () => fields.filter((f) => match[f.name] === undefined);
  const openCols = () => cols.filter((c) => !used.has(c.i));
  for (const f of fields) { const c = openCols().find((o) => o.key !== "" && o.key === keyOf(f.name)); if (c) take(f, c.i); }
  // "Supplier" is what a supplier is called.
  const title = fields.find((f) => f.name === t.title);
  if (title && match[title.name] === undefined) {
    const c = openCols().find((o) => o.key !== "" && (o.key === keyOf(t.one) || o.key === keyOf(t.many)));
    if (c && fits(src, c.i, title) > 0.5) take(title, c.i);
  }
  // "Due date" and "due" are one, as long as no other column could be meant.
  const within = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && (a.every((w) => b.includes(w)) || b.every((w) => a.includes(w)));
  const pairs = openFields().map((f) => ({ f, near: openCols().filter((c) => within(wordsOf(f.name), c.words)) }));
  for (const { f, near } of pairs) {
    const only = near.length === 1 ? near[0] : undefined;
    if (only && pairs.filter((p) => p.near.includes(only)).length === 1 && fits(src, only.i, f) > 0.5) take(f, only.i);
  }
  const sure = used.size;
  // One date left and one place for a date.
  for (const type of ["date", "datetime", "email", "url", "yesno", "choice", "number"] as const) {
    const left = openFields().filter((f) => f.type === type), f = left[0];
    if (!f || left.length !== 1) continue;
    const could = openCols().filter((c) => fits(src, c.i, f) >= 0.75 && (type !== "number" || src.columns[c.i]?.kind === "number") && (type !== "yesno" || src.columns[c.i]?.kind === "yesno"));
    if (could.length === 1 && could[0]) take(f, could[0].i);
  }
  // The first column of a table is most often what its rows are called.
  if (title && match[title.name] === undefined && title.type === "text" && !used.has(0) && src.columns[0]?.kind === "text") take(title, 0);
  return { match, sure };
}

/** The list the rows suit best, or null when none of the app's lists has a field by the name of a column. */
export function pickList(lists: readonly TableSpec[], src: SourceRows): { table: TableSpec; match: Match } | null {
  let best: { table: TableSpec; match: Match; score: number } | null = null;
  for (const table of lists) {
    const { match, sure } = matchColumns(table, src);
    const score = sure * 100 + Object.keys(match).length;
    if (sure > 0 && !table.fields.some((f) => needed(f) && !settable(f)) && (!best || score > best.score)) best = { table, match, score };
  }
  return best && { table: best.table, match: best.match };
}

// ------------------------------------------------------------------ what came in before

/** What an app has had of its table. `rows` are marks of the rows, never their words; `columns` are the ones the marks are made of. */
export interface Brought { v: 1; app: string; table: string; at: number; columns: string[]; match: Record<string, string>; rows: string[] }

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
/** `app`: the id it is installed under. Another one is another copy, with data of its own. */
export function readBrought(v: unknown, app: string): Brought | null {
  const b = v as Partial<Brought> | null | undefined;
  if (!b || typeof b !== "object" || b.v !== 1 || b.app !== app || typeof b.table !== "string" || typeof b.at !== "number" || !strings(b.columns) || !strings(b.rows) || !b.rows.length) return null;
  const match = b.match && typeof b.match === "object" ? Object.fromEntries(Object.entries(b.match).filter(([, c]) => typeof c === "string")) : {};
  return { v: 1, app, table: b.table, at: b.at, columns: b.columns, match, rows: b.rows };
}

/** A short mark of some words: the same for the same words, and nothing to read them back from. */
export function markOf(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const namesOf = (src: SourceRows, match: Match): string[] => [...new Set(Object.values(match).map((i) => src.columns[i]?.name ?? ""))];
/** The match kept from the last time, as far as its columns are still there. */
export function matchAgain(before: Brought, t: TableSpec, src: SourceRows): Match {
  return Object.fromEntries(Object.entries(before.match).flatMap(([field, column]) => {
    const i = src.columns.findIndex((c) => c.name === column);
    return i >= 0 && t.fields.some((f) => f.name === field && settable(f)) ? [[field, i]] : [];
  }));
}

/** The record of what came in, with these rows added to it, or taken out again (Undo). Null when nothing is left. */
export function withRows(before: Brought | null, o: { app: string; table: string; at: number; src: SourceRows; match: Match; marks: readonly string[] }): Brought {
  return {
    v: 1, app: o.app, table: o.table, at: o.at, columns: before?.columns ?? namesOf(o.src, o.match),
    match: Object.fromEntries(Object.entries(o.match).map(([f, i]) => [f, o.src.columns[i]?.name ?? ""])), rows: [...(before?.rows ?? []), ...o.marks],
  };
}
export function withoutRows(b: Brought, marks: readonly string[]): Brought | null {
  const rows = [...b.rows];
  for (const m of marks) { const i = rows.lastIndexOf(m); if (i >= 0) rows.splice(i, 1); }
  return rows.length ? { ...b, rows } : null;
}

// ------------------------------------------------------------------ what would come in

export interface ReadyRow { input: Record<string, unknown>; mark: string }
export interface Plan {
  /** Every row that can come in and has not yet, in the table's order. */
  ready: ReadyRow[];
  /** How many of `ready` one press brings. */
  now: number;
  /** Rows the list has no room for. */
  noRoom: number;
  /** Rows without something the app needs, by the first field they lack. */
  lacking: { field: string; count: number }[];
  /** Values a field could not keep. `becomes`: the choice such a row gets, since a choice is never empty. */
  unfit: { field: string; count: number; becomes?: string }[];
  /** Values longer than the app keeps. */
  cut: number;
  /** The columns that go nowhere. */
  unused: string[];
  /** What the first row gives each field, as the app will keep it. */
  first: Record<string, string>;
}

const shown = (v: unknown): string => (v === undefined ? "" : v === true ? "Yes" : v === false ? "No" : Array.isArray(v) ? v.join(", ") : String(v));

/** `has`: how many records the list has now. */
export function planRows(t: TableSpec, src: SourceRows, match: Match, before: Brought | null, has: number): Plan {
  const fields = t.fields.filter((f) => settable(f) && match[f.name] !== undefined);
  const lacking = new Map<string, number>(), unfit = new Map<TableField, number>(), first: Record<string, string> = {};
  const columns = (before?.columns ?? namesOf(src, match)).map((name) => src.columns.findIndex((c) => c.name === name));
  const plan: Plan = { ready: [], now: 0, noRoom: 0, lacking: [], unfit: [], cut: 0, unused: src.columns.filter((_, i) => !Object.values(match).includes(i)).map((c) => c.name), first };
  // A column the marks were made of is gone or has another name: every row would look new, and all of them would come in twice.
  if (before && columns.some((c) => c < 0)) return plan;
  const came = new Map<string, number>();
  for (const m of before?.rows ?? []) came.set(m, (came.get(m) ?? 0) + 1);
  for (let r = 0; r < src.rows; r++) {
    const mark = markOf(JSON.stringify(columns.map((c) => src.text(r, c).trim())));
    // Two rows that read the same are two rows: each mark stands for one.
    const had = came.get(mark) ?? 0;
    if (had > 0) { came.set(mark, had - 1); continue; }
    const input: Record<string, unknown> = {}, bad: TableField[] = [];
    let cut = 0;
    for (const f of fields) {
      const col = match[f.name] as number;
      if (!src.text(r, col).trim()) continue;
      const kept = convert(f, src, r, col);
      if (!kept) { bad.push(f); continue; }
      input[f.name] = kept.value;
      if (kept.cut) cut++;
      first[f.name] ??= shown(kept.value);
    }
    // Nothing in any of the columns that are wanted: an empty line of the table.
    if (!Object.keys(input).length && !bad.length) continue;
    const lacks = t.fields.find((f) => needed(f) && input[f.name] === undefined);
    if (lacks) { lacking.set(lacks.name, (lacking.get(lacks.name) ?? 0) + 1); continue; }
    if (!Object.keys(input).length) continue;
    for (const f of bad) unfit.set(f, (unfit.get(f) ?? 0) + 1);
    plan.cut += cut;
    plan.ready.push({ input, mark });
  }
  const room = Math.max(0, RECORD_LIMITS.rows - has);
  plan.now = Math.min(plan.ready.length, AT_ONCE, room);
  plan.noRoom = Math.max(0, plan.ready.length - room);
  plan.lacking = [...lacking].map(([field, count]) => ({ field, count }));
  plan.unfit = [...unfit].map(([f, count]) => ({ field: f.name, count, ...(f.type === "choice" && f.options?.[0] ? { becomes: f.options[0] } : {}) }));
  return plan;
}

// ------------------------------------------------------------------ words

const num = (n: number) => n.toLocaleString("en-US");
export const rowsWord = (n: number) => `${num(n)} ${n === 1 ? "row" : "rows"}`;
const listed = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const some = (xs: readonly string[]) => listed(xs.length > 6 ? [...xs.slice(0, 5), `${xs.length - 5} more`] : xs);

/** What the sheet says under the match: only what is so. */
export function planNotes(plan: Plan, t: TableSpec, again: boolean): string[] {
  const out: string[] = [];
  if (again && plan.ready.length) out.push(`These rows are new or changed since the last time. A changed row comes in as a new ${t.one}; the earlier one stays.`);
  if (plan.unused.length) out.push(`Not used: ${some(plan.unused)}.`);
  const empty = plan.unfit.filter((u) => u.becomes === undefined), total = empty.reduce((n, u) => n + u.count, 0);
  if (total) out.push(`${num(total)} ${total === 1 ? "value does not fit its field and stays" : "values do not fit their field and stay"} empty: ${listed(empty.map((u) => `${num(u.count)} in ${fieldLabel(u.field)}`))}.`);
  for (const u of plan.unfit) if (u.becomes !== undefined) out.push(`${num(u.count)} ${u.count === 1 ? "value of" : "values of"} ${fieldLabel(u.field)} ${u.count === 1 ? "is" : "are"} not one of the app's choices and ${u.count === 1 ? "becomes" : "become"} “${u.becomes}”.`);
  if (plan.cut) out.push(`${num(plan.cut)} ${plan.cut === 1 ? "text is" : "texts are"} longer than the app keeps and ${plan.cut === 1 ? "is" : "are"} cut short.`);
  for (const l of plan.lacking) out.push(`${rowsWord(l.count)} without ${fieldLabel(l.field).toLowerCase()} ${l.count === 1 ? "stays" : "stay"} out, because the app needs it.`);
  if (plan.noRoom) out.push(`The app can keep ${num(RECORD_LIMITS.rows)} ${t.many}, so ${rowsWord(plan.noRoom)} ${plan.noRoom === 1 ? "has" : "have"} no room.`);
  if (plan.ready.length - plan.noRoom > plan.now) out.push(`${num(AT_ONCE)} rows come in at a time. Bring in the rest after that.`);
  return out;
}
