// "Make an app from this" (Labs: core setting `labs.makeapp`; docs/design/cross-app-flow.md, "Make an app from this"). An app hands
// Builder one thing the person has in front of them (a note, a table, a task, an event, a file, a page, words) and Builder opens
// with it: what it holds is shown, words to start from are in the box, and nothing is made until the person presses Make it.
//
//   const r = await mini.intents.send(makeAppRequest({ kind: "note", title, text, list, back: { view: "main", params: { noteId } } }));
//
// What crosses is what the person sees there, cut to the limits below, and `back`: the view params that open it again in the app that
// sent it (ids only, read with `parseIntentBack`). Which app that is, is always the host-told `from`, never something in the data.
// Builder reads it with `readAppSeed`: only these fields, each cut again, and anything malformed is no seed.
import type { IntentBack } from "@mini/types";
import { parseIntentBack } from "./intents";
import { isRecord } from "./protocol";

export const MAKE_APP_INTENT = "make.app";
/** The command the shell sends an app while the lab is on and Builder is here (`{ on }`). */
export const MAKE_APP_COMMAND = "labs.makeapp";
/** What a menu row says. One wording everywhere, so a person learns it once. */
export const MAKE_APP_LABEL = "Make an app from this…";

/** `passage`: words picked out of something longer. `tasks`: several tasks together, such as a column of a board. */
export const SEED_KINDS = ["note", "table", "task", "tasks", "event", "file", "page", "passage", "chat"] as const;
export type SeedKind = (typeof SEED_KINDS)[number];

/** What a column holds, as far as the sender knows. `choice` has a few values that come up again and again. */
export const SEED_COLUMN_TYPES = ["text", "number", "date", "yesno", "choice", "link", "email"] as const;
export type SeedColumnType = (typeof SEED_COLUMN_TYPES)[number];
export interface SeedColumn {
  name: string; type?: SeedColumnType; choices?: string[];
  /** In a `sheet`: the sending app keeps this kind itself, with these choices in this order. Without it, `type` is a guess from the cells. */
  known?: true;
}
export interface SeedTable {
  columns: SeedColumn[];
  /** The first few rows as they are shown, a cell for each column. */
  rows: string[][];
  /** How many rows there are in all. */
  count: number;
}
/**
 * The same table whole, for an app that is made from it without a model: every row, as far as SEED_SHEET allows. Builder keeps it on this
 * device. It is never shown to a model, and never in an app's package.
 */
export interface SeedSheet {
  /** What the table itself is called, when that is not the name of the thing it is in. */
  name?: string;
  /** A column may have no name here. */
  columns: SeedColumn[];
  rows: string[][];
  /** How many rows there are in all: more than `rows` when only the first ones came. */
  count: number;
  /** There are more rows than `count` says, and nobody knows how many. */
  part?: true;
  /** There were more columns than came. */
  wide?: true;
}
/** One line of a list the thing holds: a to-do, a step, a task. `done` only when it can be ticked off. */
export interface SeedItem { text: string; done?: boolean }

export interface AppSeed {
  v: 1;
  /** New for each press, so that a view that comes back with the same params starts nothing twice. */
  id: string;
  /** When it was pressed (ms). */
  at: number;
  kind: SeedKind;
  title: string;
  /** What it says, in plain words or Markdown. */
  text?: string;
  /** There was more text than is sent. */
  cut?: true;
  list?: SeedItem[];
  table?: SeedTable;
  sheet?: SeedSheet;
  back?: IntentBack;
}
/** `table.rows` can hold every row: the first ones are shown, and all of them go in `sheet`. A `sheet` of its own takes their place. */
export type AppSeedInput = Omit<AppSeed, "v" | "id" | "at" | "cut" | "back"> & { back?: IntentBack };

export const SEED_LIMITS = { title: 120, text: 6000, items: 80, item: 200, columns: 24, column: 60, choices: 8, choice: 40, rows: 5, cell: 80 } as const;
/**
 * What a whole table may be. `bytes` is its rows as JSON: a view is opened by an event, and WebKit on Linux loses one over about 850 KB
 * (measured for "Open in Tables", apps/browser/src/openInTables.ts), so with the rest of a seed it has to stay under that.
 */
export const SEED_SHEET = { columns: 60, rows: 5000, cell: 10_000, choices: 24, choice: 60, bytes: 750_000 } as const;
/** A seed older than this is not used: view params can come back with a restored layout long after the press. */
export const SEED_MAX_AGE_MS = 10 * 60_000;

const ID = /^[a-z0-9]{8,40}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (v: unknown, max: number): string => (typeof v === "string" ? cut(v.replace(/[\u0000-\u001f\u007f\u200b\u202a-\u202e\u2028\u2029\u2066-\u2069\ufeff\s]+/g, " ").trim(), max) : "");
const block = (v: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\n{3,}/g, "\n\n").trim();
const cut = (s: string, max: number): string => { const c = [...s]; return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : s; };

function readColumn(v: unknown): SeedColumn | null {
  if (!isRecord(v)) return null;
  const name = line(v.name, SEED_LIMITS.column);
  if (!name) return null;
  const type = SEED_COLUMN_TYPES.find((t) => t === v.type);
  const choices = type === "choice" && Array.isArray(v.choices) ? [...new Set(v.choices.map((c) => line(c, SEED_LIMITS.choice)).filter(Boolean))].slice(0, SEED_LIMITS.choices) : [];
  return { name, ...(type ? { type } : {}), ...(choices.length ? { choices } : {}) };
}

/** A table with at least one named column. A column without a name goes, with its cells. */
function readTable(v: unknown): SeedTable | null {
  if (!isRecord(v) || !Array.isArray(v.columns)) return null;
  const at: number[] = [];
  const columns: SeedColumn[] = [];
  v.columns.forEach((c, i) => {
    const read = columns.length < SEED_LIMITS.columns ? readColumn(c) : null;
    if (read) { columns.push(read); at.push(i); }
  });
  if (!columns.length) return null;
  const rows = (Array.isArray(v.rows) ? v.rows : []).filter((r): r is unknown[] => Array.isArray(r)).slice(0, SEED_LIMITS.rows).map((r) => at.map((i) => line(r[i], SEED_LIMITS.cell)));
  const count = typeof v.count === "number" && Number.isFinite(v.count) && v.count >= rows.length ? Math.floor(v.count) : rows.length;
  return { columns, rows, count };
}

const bytesOf = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
/** A whole table, or null when there is none, or when only its first rows were given to look at. */
function readSheet(v: unknown): SeedSheet | null {
  if (!isRecord(v) || !Array.isArray(v.columns) || !v.columns.length || !Array.isArray(v.rows)) return null;
  const columns = v.columns.slice(0, SEED_SHEET.columns).map((c): SeedColumn => {
    const from = isRecord(c) ? c : {}, type = SEED_COLUMN_TYPES.find((t) => t === from.type);
    const choices = type === "choice" && Array.isArray(from.choices) ? [...new Set(from.choices.map((w) => line(w, SEED_SHEET.choice)).filter(Boolean))].slice(0, SEED_SHEET.choices) : [];
    return { name: line(from.name, SEED_LIMITS.column), ...(type ? { type } : {}), ...(choices.length ? { choices } : {}), ...(type && from.known === true ? { known: true as const } : {}) };
  });
  const rows: string[][] = [];
  let bytes = 0;
  for (const r of v.rows.slice(0, SEED_SHEET.rows)) {
    const row = columns.map((_, i) => { const c = Array.isArray(r) ? r[i] : ""; return typeof c === "string" ? cut(block(c), SEED_SHEET.cell) : ""; });
    bytes += bytesOf(row) + 1;
    if (bytes > SEED_SHEET.bytes) break;
    rows.push(row);
  }
  const count = typeof v.count === "number" && Number.isFinite(v.count) ? Math.max(Math.floor(v.count), v.rows.length) : v.rows.length;
  if (!rows.length || (v.rows.length <= SEED_LIMITS.rows && count > v.rows.length)) return null;
  const name = line(v.name, SEED_LIMITS.title);
  return { ...(name ? { name } : {}), columns, rows, count, ...(v.part === true ? { part: true as const } : {}), ...(v.columns.length > columns.length || v.wide === true ? { wide: true as const } : {}) };
}

function readList(v: unknown): SeedItem[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((i): SeedItem[] => {
    const text = isRecord(i) ? line(i.text, SEED_LIMITS.item) : "";
    return text ? [{ text, ...(isRecord(i) && typeof i.done === "boolean" ? { done: i.done } : {}) }] : [];
  }).slice(0, SEED_LIMITS.items);
}

function build(v: Record<string, unknown>, id: string, at: number): AppSeed | null {
  const kind = SEED_KINDS.find((k) => k === v.kind);
  const title = line(v.title, SEED_LIMITS.title);
  if (!kind || !title) return null;
  const whole = typeof v.text === "string" ? block(v.text) : "";
  const text = [...whole].slice(0, SEED_LIMITS.text).join("");
  const list = readList(v.list);
  const table = readTable(v.table);
  const sheet = readSheet(v.sheet);
  const back = parseIntentBack(v.back);
  return {
    v: 1, id, at, kind, title, ...(text ? { text } : {}), ...(text.length < whole.length || (text && v.cut === true) ? { cut: true as const } : {}),
    ...(list.length ? { list } : {}), ...(table ? { table } : {}), ...(sheet ? { sheet } : {}), ...(back ? { back } : {}),
  };
}

/** What to send for one press: `mini.intents.send(makeAppRequest(…))`. A thing with no name goes by its kind. */
export function makeAppRequest(input: AppSeedInput, now: number = Date.now(), random: () => number = Math.random): { intent: typeof MAKE_APP_INTENT; data: AppSeed } {
  let id = "";
  for (let i = 0; i < 16; i++) id += Math.floor(random() * 36).toString(36);
  const seed = build({ ...input, sheet: input.sheet ?? input.table, title: line(input.title, SEED_LIMITS.title) || `Untitled ${input.kind}` }, id, now);
  if (!seed) throw new TypeError("makeAppRequest needs a kind Builder knows");
  return { intent: MAKE_APP_INTENT, data: seed };
}

/** A received `make.app`, read strictly. `old`: a real one, pressed too long ago to act on now. Null when it is not one. */
export function readAppSeed(data: unknown, now: number = Date.now()): AppSeed | "old" | null {
  if (!isRecord(data) || data.v !== 1 || typeof data.id !== "string" || !ID.test(data.id) || typeof data.at !== "number" || !Number.isFinite(data.at)) return null;
  const seed = build(data, data.id, data.at);
  return seed && Math.abs(now - data.at) > SEED_MAX_AGE_MS ? "old" : seed;
}
