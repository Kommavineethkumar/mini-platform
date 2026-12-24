// What a document from facts is asked for (`agent.report.write.v1`), checked. The words are the model's; every figure and
// name out of an app is a fact, and a fact says where to read it and what to do with it. The model never writes a fact's value:
// ./work.ts copies or works it out. Pure.
import { unsanitizeToolName } from "../tools";

export const MOST_FACTS = 40, MOST_READS = 12, MOST_ROWS = 100;
const MOST_TEXT = 60_000, MOST_TITLE = 160;

export type FactAs = "text" | "number" | "money" | "date" | "time" | "duration" | "percent";
export type RowCalc = "sum" | "count" | "average" | "min" | "max" | "list" | "table";
export type FactCalc = "sum" | "difference" | "average" | "share" | "change";
/** One test a row has to pass. */
export interface Where { field: string; is?: unknown; not?: unknown; has?: string; from?: string | number; to?: string | number }
export interface Column { field: string; title?: string; as?: FactAs }

interface Shown { name: string; as?: FactAs; currency?: string }
export interface FactRead { action: string; input: Record<string, unknown> }
/** One value of an answer, as it stands there. */
export interface ValueFact extends Shown { kind: "value"; read: FactRead; value: string }
/** Exact words of a text: a page, a file, a note. */
export interface QuoteFact extends Shown { kind: "quote"; read: FactRead; quote: string }
/** A list of an answer: added up, counted, or drawn. */
export interface RowsFact extends Shown { kind: "rows"; read: FactRead; rows: string; where: Where[]; calc: RowCalc; field?: string; show: Column[]; sort?: string; most?: number }
/** Worked out from facts before it. */
export interface OfFact extends Shown { kind: "of"; of: string[]; calc: FactCalc }
export type Fact = ValueFact | QuoteFact | RowsFact | OfFact;

export interface DocumentAsk { id?: string; heading?: string; title: string; text: string; facts: Fact[] }

const AS: readonly string[] = ["text", "number", "money", "date", "time", "duration", "percent"];
const ROW_CALC: readonly string[] = ["sum", "count", "average", "min", "max", "list", "table"];
const FACT_CALC: readonly string[] = ["sum", "difference", "average", "share", "change"];
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** Where the text puts a fact. */
export const SLOT = /\{\{\s*([A-Za-z0-9_-]{1,60})\s*\}\}/g;

const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, most = 200): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, most) : undefined);
export const isBlock = (f: Fact): boolean => f.kind === "rows" && (f.calc === "list" || f.calc === "table");

function whereOf(v: unknown): Where[] | string {
  if (v === undefined) return [];
  const out: Where[] = [];
  for (const w of Array.isArray(v) ? v : [v]) {
    const field = rec(w) ? str(w.field) : undefined;
    if (!rec(w) || !field) return "each where needs a field";
    const keep: Where = { field };
    if (w.is !== undefined) keep.is = w.is;
    if (w.not !== undefined) keep.not = w.not;
    if (str(w.has)) keep.has = str(w.has);
    for (const end of ["from", "to"] as const) { const x = w[end]; if (typeof x === "string" || typeof x === "number") keep[end] = x; }
    if (Object.keys(keep).length < 2) return `where ${field} needs is, not, has, from or to`;
    out.push(keep);
  }
  return out.slice(0, 6);
}

function columnsOf(v: unknown): Column[] {
  return (Array.isArray(v) ? v : v === undefined ? [] : [v]).flatMap((c): Column[] => {
    if (typeof c === "string" && c.trim()) return [{ field: c.trim().slice(0, 200) }];
    const field = rec(c) ? str(c.field) : undefined;
    if (!rec(c) || !field) return [];
    return [{ field, ...(str(c.title, 40) ? { title: str(c.title, 40) } : {}), ...(AS.includes(c.as as string) ? { as: c.as as FactAs } : {}) }];
  }).slice(0, 6);
}

/** One fact, or what is wrong with it. */
function factOf(v: unknown, before: ReadonlySet<string>): Fact | string {
  if (!rec(v)) return "a fact is an object with a name";
  const name = str(v.name, 60);
  if (!name || !NAME.test(name)) return `"${name ?? ""}" is not a name for a fact: letters, digits, - and _, starting with a letter`;
  const no = (why: string) => `${name}: ${why}`;
  if (before.has(name)) return no("two facts have this name");
  if (v.as !== undefined && !AS.includes(v.as as string)) return no(`as is one of ${AS.join(", ")}`);
  const shown: Shown = { name, ...(v.as ? { as: v.as as FactAs } : {}), ...(str(v.currency, 60) ? { currency: str(v.currency, 60) } : {}) };
  if (v.of !== undefined) {
    const of = (Array.isArray(v.of) ? v.of : [v.of]).filter((x): x is string => typeof x === "string");
    if (!FACT_CALC.includes(v.calc as string)) return no(`with of, calc is one of ${FACT_CALC.join(", ")}`);
    const missing = of.find((x) => !before.has(x));
    if (missing) return no(`it is worked out from "${missing}", which is not a fact above it`);
    if ((v.calc === "share" || v.calc === "change") && of.length !== 2) return no(`${v.calc} needs two facts in of`);
    if (of.length < 2) return no("of needs two facts or more");
    return { ...shown, kind: "of", of: of.slice(0, 20), calc: v.calc as FactCalc };
  }
  const action = str(v.action);
  if (!action) return no("say which action it is read with (action and input), or which facts it is worked out from (of)");
  if (v.input !== undefined && !rec(v.input)) return no("input is an object, the same as for the action itself");
  const read: FactRead = { action: action.includes("__") ? unsanitizeToolName(action) : action, input: rec(v.input) ? v.input : {} };
  if (str(v.quote, 600)) return { ...shown, kind: "quote", read, quote: str(v.quote, 600)! };
  if (typeof v.rows === "string") {
    if (!ROW_CALC.includes(v.calc as string)) return no(`with rows, calc is one of ${ROW_CALC.join(", ")}`);
    const calc = v.calc as RowCalc, where = whereOf(v.where), show = columnsOf(v.show), field = str(v.field);
    if (typeof where === "string") return no(where);
    if ((calc === "list" || calc === "table") && !show.length) return no("a list or a table needs show: the fields to draw");
    if (!field && !["count", "list", "table"].includes(calc)) return no(`${calc} needs field: the number of each row`);
    return { ...shown, kind: "rows", read, rows: v.rows.trim(), where, calc, show, ...(field ? { field } : {}), ...(str(v.sort) ? { sort: str(v.sort) } : {}), ...(Number.isSafeInteger(v.most) && (v.most as number) > 0 ? { most: Math.min(v.most as number, MOST_ROWS) } : {}) };
  }
  const value = str(v.value);
  if (!value) return no("say what to take of the answer: value (a path), rows (a path to a list) or quote (exact words)");
  return { ...shown, kind: "value", read, value };
}

/** What was asked for, or everything that is wrong with it at once. */
export function documentAsk(input: unknown): DocumentAsk | { error: string } {
  if (!rec(input)) return { error: "Give a title, a text and its facts." };
  const id = str(input.id), title = str(input.title, MOST_TITLE)?.replace(/^#+\s*/, "").replace(/\s+/g, " ") ?? "", heading = str(input.heading, MOST_TITLE);
  const text = typeof input.text === "string" ? input.text.replace(/\r\n?/g, "\n").trim() : "";
  if (!id && !title) return { error: "title is missing: what the document is called." };
  if (!text) return { error: "text is missing: the document's words, with {{name}} where each fact goes." };
  if (text.length > MOST_TEXT) return { error: `text is too long: at most ${MOST_TEXT} characters.` };
  const raw = Array.isArray(input.facts) ? input.facts : [];
  if (raw.length > MOST_FACTS) return { error: `At most ${MOST_FACTS} facts in one document.` };
  const names = new Set<string>(), facts: Fact[] = [], wrong: string[] = [];
  for (const v of raw) {
    const f = factOf(v, names);
    if (typeof f === "string") wrong.push(f);
    else { names.add(f.name); facts.push(f); }
  }
  const used = new Set([...text.matchAll(SLOT)].map((m) => m[1]!));
  if (!wrong.length) for (const name of used) if (!names.has(name)) wrong.push(`the text has {{${name}}}, and no fact has that name`);
  const needed = new Set([...used, ...facts.flatMap((f) => (f.kind === "of" ? f.of : []))]);
  for (const f of facts) {
    if (!needed.has(f.name)) wrong.push(`${f.name}: the text never says {{${f.name}}}`);
    if (isBlock(f)) for (const line of text.split("\n")) if (line.includes(`{{${f.name}}}`) && line.trim() !== `{{${f.name}}}`) { wrong.push(`${f.name}: a ${(f as RowsFact).calc} stands on a line of its own`); break; }
  }
  if (!facts.length && !wrong.length) wrong.push("there are no facts. For a note without any, use the action that creates a note");
  if (new Set(facts.flatMap((f) => (f.kind === "of" ? [] : [readKey(f.read)]))).size > MOST_READS) wrong.push(`the facts come from more than ${MOST_READS} different calls`);
  if (wrong.length) return { error: wrong.slice(0, 12).map((w) => `- ${w}`).join("\n") };
  return { ...(id ? { id } : {}), ...(heading ? { heading } : {}), title, text, facts };
}

const stable = (v: unknown): string => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : rec(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v) ?? "null");
/** The same call, however its input was ordered: two facts from one answer are read once. */
export const readKey = (r: FactRead): string => `${r.action} ${stable(r.input)}`;
