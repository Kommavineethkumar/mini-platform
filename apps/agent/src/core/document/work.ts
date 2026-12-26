// The value of each fact of a document, taken from what the apps answered: copied, counted, added up or worked out from other
// facts. No model takes part. A fact that can't be had says why, in words that let the caller mend it, and is never guessed:
// a field that is not there, rows the app left out of a total, or amounts in two currencies. Pure.
import type { Column, Fact, FactAs, FactRead, RowsFact, Where } from "./ask";
import { MOST_ROWS, readKey } from "./ask";
import { clean, CURRENCY, moneyText, plain, shown } from "./show";

/** The key of the one row that says there are none. */
export const NONE = "~none";
/** One row of a list or a table: what it is (`key`), so it is found again when its words change. */
export interface Row { key: string; line: string }
export interface Block { kind: "list" | "table"; head: string[]; rows: Row[] }
export interface Worked {
  name: string;
  /** What stands in the text. Empty for a block. */
  text: string;
  block?: Block;
  /** How it came about, for its line at the end: "14 amounts added up". */
  how: string;
  /** The apps it rests on, by the actions that were read. */
  from: string[];
  /** What it is about, one for each thing that was used: the ids round the value, the nearest first. Left out when that is not known, or are many. */
  things?: Thing[];
  /** For facts worked out from this one: a number, or an amount in each currency. */
  sums?: Map<string, number>;
  as?: FactAs;
}
/** Something in an app's answer, by the ids it could be known by there. */
export interface Thing { action: string; ids: string[] }
export interface Trouble { name: string; why: string }
/** What the calls answered, by `readKey`: the output, or why there is none. */
export type Answers = ReadonlyMap<string, { output: unknown } | { why: string }>;

type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const own = (v: Rec, k: string): unknown => (Object.hasOwn(v, k) ? v[k] : undefined);

/** The steps of `trip.days[0].title`, `bills[].amount` or `$.total`. */
const steps = (path: string): string[] => path.replace(/^\$\.?/, "").replace(/\[(\d*)\]/g, ".$1").split(".").map((s) => s.trim()).filter(Boolean);

/** What stands at a path. A list on the way is gone through, so `days.entries` is every entry of every day. */
export function at(value: unknown, path: string): unknown {
  let v = value;
  for (const step of steps(path)) {
    if (Array.isArray(v)) v = /^\d+$/.test(step) ? v[Number(step)] : v.flatMap((x) => { const y = rec(x) ? own(x, step) : undefined; return y === undefined ? [] : Array.isArray(y) ? y : [y]; });
    else if (rec(v)) v = own(v, step);
    else return undefined;
  }
  return v;
}

/** More things than a source line could name are not looked up. */
const MOST_THINGS = 12;
const idOf = (v: unknown): string[] => (rec(v) ? [own(v, "id"), own(v, "key")].flatMap((x) => (typeof x === "string" && x.length <= 110 && x ? [x] : typeof x === "number" ? [String(x)] : [])) : []);
/** The ids of what stands round a path, the nearest first. Past a list with no number there is no one thing. */
function idsRound(output: unknown, path: string): string[] {
  const all = steps(path), out: string[] = [];
  for (let n = 0; n <= all.length; n++) {
    const v = n ? at(output, all.slice(0, n).join(".")) : output;
    if (Array.isArray(v) && !/^\d+$/.test(all[n] ?? "")) break;
    out.unshift(...idOf(v));
  }
  return out;
}
/** The thing that was asked for by its id: `{ id }`, `{ tripId }`. */
const idsAsked = (input: Rec): string[] => Object.entries(input).flatMap(([k, v]) => (/^id$|Id$/.test(k) && typeof v === "string" && v && v.length <= 110 ? [v] : []));
const thingsOf = (action: string, ids: string[][]): { things?: Thing[] } => (ids.length && ids.length <= MOST_THINGS && ids.every((x) => x.length) ? { things: ids.map((x) => ({ action, ids: [...new Set(x)] })) } : {});

/** The names a caller could have meant, where a path stops leading anywhere. */
function fieldsAt(value: unknown, path: string): string {
  let v = value, here = "";
  for (const step of steps(path)) {
    const next = at(v, step);
    if (next === undefined || (Array.isArray(next) && !next.length)) break;
    v = next; here = here ? `${here}.${step}` : step;
  }
  if (Array.isArray(v)) { v = v.find(rec); here = here ? `each of ${here}` : "each row"; }
  const names = rec(v) ? Object.keys(v).slice(0, 24) : [];
  return names.length ? ` ${here ? `In ${here}` : "The answer"} there is: ${names.join(", ")}.` : "";
}

const fold = (v: unknown): string => String(v ?? "").normalize("NFKC").toLowerCase().trim();
const inOrder = (a: unknown, b: unknown): number => (typeof a === "number" && typeof b === "number" ? a - b : String(a ?? "") < String(b ?? "") ? -1 : String(a ?? "") > String(b ?? "") ? 1 : 0);

function passes(row: unknown, w: Where): boolean {
  const v = at(row, w.field);
  if (w.is !== undefined && !(Array.isArray(v) ? v.some((x) => fold(x) === fold(w.is)) : fold(v) === fold(w.is))) return false;
  if (w.not !== undefined && fold(v) === fold(w.not)) return false;
  if (w.has !== undefined && !fold(Array.isArray(v) ? v.join(" ") : v).includes(fold(w.has))) return false;
  if (w.from !== undefined && (v === undefined || v === null || inOrder(v, w.from) < 0)) return false;
  // "to 2026-12-31" takes in a moment on that day.
  if (w.to !== undefined && (v === undefined || v === null || inOrder(typeof v === "string" && typeof w.to === "string" ? v.slice(0, w.to.length) : v, w.to) > 0)) return false;
  return true;
}

const said = (w: Where): string => [
  w.is !== undefined ? `${w.field} is ${plain(w.is, 60)}` : "", w.not !== undefined ? `${w.field} is not ${plain(w.not, 60)}` : "", w.has !== undefined ? `${w.field} has “${plain(w.has, 60)}”` : "",
  w.from !== undefined && w.to !== undefined ? `${w.field} from ${w.from} to ${w.to}` : w.from !== undefined ? `${w.field} from ${w.from}` : w.to !== undefined ? `${w.field} up to ${w.to}` : "",
].filter(Boolean).join(", ");

/** The app says that its answer is not all there is. A total of it would be wrong without anybody seeing it. */
function cut(output: unknown): string | undefined {
  if (!rec(output)) return undefined;
  if (typeof output.more === "number" && output.more > 0) return `the app left ${output.more} more out of its answer`;
  if (output.more === true || output.truncated === true || output.incomplete === true) return "the app did not answer with all of them";
  return undefined;
}

/** The currency of an amount: the code that was given, the field that holds it, or what the row or the answer calls `currency`. */
function currencyOf(f: Fact, output: unknown, row?: unknown): string | undefined {
  if (f.currency && CURRENCY.test(f.currency)) return f.currency;
  for (const where of [row, output]) {
    const v = where === undefined ? undefined : at(where, f.currency ?? "currency");
    const code = rec(v) ? own(v, "code") : v;
    if (typeof code === "string" && CURRENCY.test(code)) return code;
  }
  return undefined;
}

/** `strict`: the document is being written, so a name that no row has is taken for a slip. Later a field may just be empty everywhere. */
interface Tell { tz: number; strict?: boolean }
const numberOf = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : undefined);

/** Sums in words, one for each currency. */
function sumsText(sums: ReadonlyMap<string, number>, as: FactAs | undefined, tz: number): string {
  if (as !== "money") return [...sums.values()].map((n) => shown(n, as, { tz }) ?? "").join(" and ");
  return [...sums].map(([code, n]) => moneyText(n, code || undefined)).join(" and ");
}

const cell = (row: unknown, c: Column, f: Fact, output: unknown, tz: number): string | undefined => {
  const v = steps(c.field).length ? at(row, c.field) : row;
  const n = c.as && ["money", "number", "percent", "duration"].includes(c.as) ? numberOf(v) ?? v : v;
  return shown(n, c.as, { tz, currency: currencyOf(f, output, row) });
};
const titled = (field: string): string => { const last = steps(field).at(-1) ?? field, words = last.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };

function blockOf(f: RowsFact, rows: unknown[], output: unknown, tz: number): Block {
  const keys = new Map<string, number>(), table = f.calc === "table";
  const drawn = rows.map((row): Row => {
    const cells = f.show.map((c) => cell(row, c, f, output, tz) ?? "");
    const id = rec(row) ? ["id", "key", "uid"].map((k) => own(row, k)).find((x) => typeof x === "string" || typeof x === "number") : undefined;
    const base = plain(id ?? cells[0] ?? "", 120) || "-", nth = keys.get(base) ?? 0;
    keys.set(base, nth + 1);
    const line = table ? `| ${cells.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |` : `- ${cells.filter(Boolean).join(", ") || "-"}`;
    return { key: nth ? `${base}#${nth}` : base, line };
  });
  const head = table ? [`| ${f.show.map((c) => plain(c.title ?? titled(c.field), 40).replace(/\|/g, "\\|")).join(" | ")} |`, `|${f.show.map((c) => (c.as && ["money", "number", "percent", "duration"].includes(c.as) ? " ---: |" : " --- |")).join("")}`] : [];
  if (!drawn.length) drawn.push({ key: NONE, line: table ? `| None |${" |".repeat(f.show.length - 1)}` : "- None" });
  return { kind: table ? "table" : "list", head, rows: drawn };
}

function fromRows(f: RowsFact, output: unknown, tell: Tell): Worked | string {
  const got = steps(f.rows).length ? at(output, f.rows) : output;
  if (!Array.isArray(got)) return `there is no list at “${f.rows}” in the answer of ${f.read.action}.${fieldsAt(output, f.rows)}`;
  // A field that no row has is a wrong name, not a row that lacks a value.
  const unknown = tell.strict && [...f.where.map((w) => w.field), ...(f.field ? [f.field] : []), ...f.show.map((c) => c.field), ...(f.sort ? [f.sort.replace(/^-/, "")] : [])]
    .find((name) => got.length > 0 && steps(name).length > 0 && got.every((r) => { const v = at(r, name); return v === undefined || (Array.isArray(v) && !v.length && !Object.hasOwn(rec(r) ? r : {}, steps(name).at(-1) ?? "")); }));
  if (unknown) return `no row of “${f.rows}” has “${unknown}”.${fieldsAt(output, f.rows)}`;
  let rows = got.filter((r) => f.where.every((w) => passes(r, w)));
  // One name to match says itself: "only Food". Anything else needs its field.
  const one = f.where.length === 1 ? f.where[0]?.is : undefined, name = typeof one === "string" && /^\p{L}[^\d]*$/u.test(one) ? plain(one, 40) : "";
  const tests = f.where.map(said).join("; "), only = name ? `, only ${name}` : tests ? `, only where ${tests}` : "";
  const base = { name: f.name, from: [f.read.action], ...(f.as ? { as: f.as } : {}) };
  const partial = cut(output), round = [...idsRound(output, f.rows), ...idsAsked(f.read.input)], about = (used: unknown[]) => thingsOf(f.read.action, used.map((r) => [...idOf(r), ...round]));
  if (f.sort) { const by = f.sort.replace(/^-/, ""), way = f.sort.startsWith("-") ? -1 : 1; rows = [...rows].sort((a, b) => way * inOrder(at(a, by), at(b, by))); }
  if (f.calc === "list" || f.calc === "table") {
    const most = f.most ?? MOST_ROWS, kept = rows.slice(0, most), left = rows.length - kept.length;
    return { ...base, ...about(kept), text: "", block: blockOf(f, kept, output, tell.tz), how: `${kept.length} listed${only}${left ? `, ${left} more not shown` : ""}${partial ? "; the app has more than it answered with" : ""}` };
  }
  if (partial) return `${partial}, so ${f.calc === "count" ? "the count" : `the ${f.calc}`} would be wrong. Ask for all of them (a higher limit, or a shorter time), or use a total the app gives itself.`;
  if (f.calc === "count") return { ...base, ...about(rows), text: shown(rows.length, "number", tell) ?? "0", sums: new Map([["", rows.length]]), how: `${rows.length} of ${got.length} counted${only}` };
  const by = new Map<string, number[]>();
  let without = 0;
  for (const row of rows) {
    const n = numberOf(at(row, f.field ?? ""));
    if (n === undefined) { without++; continue; }
    const code = f.as === "money" ? currencyOf(f, output, row) ?? "" : "";
    by.set(code, [...(by.get(code) ?? []), n]);
  }
  if (rows.length && without === rows.length) return `“${f.field}” is not a number in the rows of “${f.rows}”.`;
  if (f.calc !== "sum" && !by.size) return `there are no rows${only} to take the ${f.calc} of.`;
  const work = (ns: number[]): number => clean(f.calc === "min" ? Math.min(...ns) : f.calc === "max" ? Math.max(...ns) : ns.reduce((a, b) => a + b, 0) / (f.calc === "average" ? ns.length : 1));
  const sums = by.size ? new Map([...by].map(([code, ns]) => [code, work(ns)])) : new Map([[f.as === "money" ? currencyOf(f, output) ?? "" : "", 0]]);
  const used = rows.length - without;
  const how = { sum: `${used} ${f.as === "money" ? "amount" : "number"}${used === 1 ? "" : "s added up"}`, average: `average of ${used}`, min: `lowest of ${used}`, max: `highest of ${used}` }[f.calc];
  return { ...base, ...about(rows.filter((r) => numberOf(at(r, f.field ?? "")) !== undefined)), text: sumsText(sums, f.as, tell.tz), sums, how: `${how}${only}${without ? `, ${without} had none` : ""}` };
}

/** A figure must not be cut out of a longer one: “12” is not in “€612.40”. */
function holds(text: string, quote: string): boolean {
  const flat = text.replace(/\s+/g, " "), q = quote.replace(/\s+/g, " ").trim();
  for (let i = flat.indexOf(q); i >= 0; i = flat.indexOf(q, i + 1)) {
    const before = flat[i - 1] ?? "", after = flat.slice(i + q.length, i + q.length + 2);
    if (!(/^[\d]/.test(q) && /[\d.,]/.test(before) && /\d/.test(flat.slice(Math.max(0, i - 2), i))) && !(/\d$/.test(q) && /^(\d|[.,]\d)/.test(after))) return true;
  }
  return false;
}
function textsOf(v: unknown, out: string[], deep = 0): string[] {
  if (typeof v === "string" || typeof v === "number") out.push(String(v));
  else if (deep < 8 && v && typeof v === "object") for (const x of Object.values(v)) textsOf(x, out, deep + 1);
  return out;
}

const human = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();

function workOne(f: Fact, answers: Answers, done: ReadonlyMap<string, Worked>, tell: Tell): Worked | string {
  if (f.kind === "of") {
    const parts = f.of.map((n) => done.get(n));
    if (parts.some((p) => !p)) return `${human(f.of[parts.findIndex((p) => !p)] ?? "")} is missing, and this is worked out from it.`;
    const ps = parts as Worked[], names = f.of.map(human), from = [...new Set(ps.flatMap((p) => p.from))];
    const bad = ps.findIndex((p) => !p.sums);
    if (bad >= 0) return `“${f.of[bad]}” is not a number, so nothing can be worked out from it.`;
    const codes = new Set(ps.flatMap((p) => [...(p.sums ?? new Map()).keys()]));
    const ratio = f.calc === "share" || f.calc === "change";
    if (codes.size > 1 && f.calc !== "sum") return `the amounts are in different currencies (${[...codes].map((c) => c || "none").join(", ")}), so they can't be compared.`;
    const as = f.as ?? (ratio ? "percent" : ps.every((p) => p.as === ps[0]?.as) ? ps[0]?.as : undefined);
    const sums = new Map([...codes].map((code) => {
      const ns = ps.map((p) => p.sums?.get(code) ?? 0), [a = 0, b = 0] = ns;
      const n = f.calc === "sum" ? ns.reduce((x, y) => x + y, 0) : f.calc === "average" ? ns.reduce((x, y) => x + y, 0) / ns.length : f.calc === "difference" ? ns.slice(1).reduce((x, y) => x - y, a) : f.calc === "share" ? (a / b) * 100 : ((b - a) / Math.abs(a)) * 100;
      return [ratio ? "" : code, Number.isFinite(n) ? clean(n) : n] as const;
    }));
    if ([...sums.values()].some((n) => !Number.isFinite(n))) return `${f.calc === "share" ? names[1] : names[0]} is 0, so there is no ${f.calc}.`;
    const how = { sum: names.join(" plus "), difference: names.join(" minus "), average: `average of ${names.join(", ")}`, share: `${names[0]} as a share of ${names[1]}`, change: `from ${names[0]} to ${names[1]}` }[f.calc];
    const things = ps.flatMap((p) => p.things ?? []);
    return { name: f.name, text: sumsText(sums, as, tell.tz), sums, how, from, ...(as ? { as } : {}), ...(ps.every((p) => p.things) && things.length <= MOST_THINGS ? { things } : {}) };
  }
  const answer = answers.get(readKey(f.read));
  if (!answer) return `${f.read.action} was not read.`;
  if ("why" in answer) return answer.why;
  const { output } = answer, base = { name: f.name, from: [f.read.action], ...(f.as ? { as: f.as } : {}) };
  if (f.kind === "rows") return fromRows(f, output, tell);
  if (f.kind === "quote") return holds(textsOf(output, []).join("\n"), f.quote) ? { ...base, ...thingsOf(f.read.action, [idsAsked(f.read.input)]), text: plain(f.quote, 600), how: "in these words" } : `the words “${plain(f.quote, 80)}” are not in the answer of ${f.read.action}. Copy them exactly.`;
  const v = at(output, f.value);
  if (v === undefined || v === null || v === "") return v === undefined ? `there is no “${f.value}” in the answer of ${f.read.action}.${fieldsAt(output, f.value)}` : `“${f.value}” is empty in ${f.read.action}.`;
  const currency = f.as === "money" ? currencyOf(f, output) : undefined, n = f.as && !["text", "date", "time"].includes(f.as) ? numberOf(v) ?? v : v;
  const text = shown(n, f.as, { currency, tz: tell.tz });
  if (text === undefined) return Array.isArray(v) || rec(v) ? `“${f.value}” holds more than one value. Use rows for a list, or a longer path.${fieldsAt(output, f.value)}` : `“${f.value}” is ${JSON.stringify(v)?.slice(0, 60)}, which is not ${f.as === "money" ? "an amount" : `a ${f.as}`}.`;
  return { ...base, ...thingsOf(f.read.action, [[...idsRound(output, f.value), ...idsAsked(f.read.input)]]), text, how: "as shown there", ...(typeof n === "number" ? { sums: new Map([[currency ?? "", n]]) } : {}) };
}

/** Every fact, in order. */
export function workOut(facts: readonly Fact[], answers: Answers, tell: Tell): { worked: Map<string, Worked>; troubles: Trouble[] } {
  const worked = new Map<string, Worked>(), troubles: Trouble[] = [];
  for (const f of facts) {
    const w = workOne(f, answers, worked, tell);
    if (typeof w === "string") troubles.push({ name: f.name, why: w });
    else worked.set(f.name, w);
  }
  return { worked, troubles };
}

/** The calls the facts need, each once. */
export function readsOf(facts: readonly Fact[]): FactRead[] {
  const all = new Map<string, FactRead>();
  for (const f of facts) if (f.kind !== "of") all.set(readKey(f.read), f.read);
  return [...all.values()];
}
