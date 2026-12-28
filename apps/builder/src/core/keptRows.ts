// The rows of the spreadsheet an app was made from (docs/design/builder-from-sheet.md). They are never part of the app: they stay in
// Builder's own storage on this device, beside the draft, are shown in its preview, and go into the app through its own import action
// once the person has added it to Mini. Then the copy here goes. Deleting the draft deletes it too.
//
//   builder:rows:<project>        what is kept: the list it belongs to, how many, and the name this list goes in under
//   builder:rows:<project>:<n>    the rows, a part at a time, as the import action takes them
//
// The records that go along with a copy of an app wait here the same way (takeRecords.ts): each part then says its own list, and the
// records in it have the ids that the import action gives them, so that links between them hold.
//
// Pure: no DOM, no Preact.
import { IMPORT_ROWS } from "./app/bring";
import { RECORD_PREFIX, recordActionIds, tablesOf } from "./app/records";
import { namespaceOf } from "./app/surfaces";
import { ROWS_KEY as PREFIX } from "./persist";
import { fitTo, type RowNote, type SheetRows } from "./fromSheet";
import type { Draft } from "./types";

export interface RowsKv {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete?(key: string): Promise<unknown>;
  list?(prefix?: string): Promise<string[]>;
}

/** The most Builder keeps for one app, as JSON. */
export const KEEP_MAX = 4 * 1024 * 1024;
/** One part, under the 1 MB Mini keeps under one key. */
const PART_MAX = 700_000;
export const TOO_BIG = "These rows are too much to keep here. The app is made without them. Once it is in your Mini, bring them in there with Bring in from a spreadsheet.";

export interface KeptRows {
  table: string;
  /** Many of them, in words. */
  many: string;
  count: number;
  parts: number;
  /** The name this list goes in under, so that it goes in once (records.ts "once"). */
  once: string;
  /** Records of the app this one was copied from, of all its lists: each part has its own `table`. */
  records?: true;
}
export interface Part { records: Record<string, unknown>[]; at: number[]; table?: string }
/** What is kept, with its rows. */
export interface HeldRows { kept: KeptRows; parts: Part[] }

const size = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** The rows in parts, or null when they are more than Builder keeps. */
export function partsOf(rows: Pick<SheetRows, "records" | "at">): Part[] | null {
  const cut = cutUp(rows);
  return cut && cut.map((c) => c.part);
}
export function cutUp(rows: Pick<SheetRows, "records" | "at">): { part: Part; bytes: number }[] | null {
  const parts: { part: Part; bytes: number }[] = [];
  let part: Part = { records: [], at: [] };
  let bytes = 0;
  let all = 0;
  rows.records.forEach((r, i) => {
    const n = size(r) + 8;
    if (part.records.length >= IMPORT_ROWS || (bytes + n > PART_MAX && part.records.length > 0)) {
      parts.push({ part, bytes });
      part = { records: [], at: [] };
      bytes = 0;
    }
    part.records.push(r);
    part.at.push(rows.at[i] ?? i + 1);
    bytes += n;
    all += n;
  });
  if (part.records.length) parts.push({ part, bytes });
  return all > KEEP_MAX ? null : parts;
}

export const holdRows = (parts: Part[], table: string, many: string, once: string): HeldRows =>
  ({ kept: { table, many, count: parts.reduce((n, p) => n + p.records.length, 0), parts: parts.length, once }, parts });

/** The records of a copy, in parts that each say their list. */
export const holdRecords = (parts: Part[], once: string): HeldRows =>
  ({ kept: { table: parts[0]?.table ?? "", many: "records", count: parts.reduce((n, p) => n + p.records.length, 0), parts: parts.length, once, records: true }, parts });

/** The id that the import action gives a record of a part: `row` is counted from 1 (records.ts "once"). */
export const givenId = (once: string, part: number, row: number): string => `${once}-${part}-${row}`;

const isKept = (v: unknown): v is KeptRows => {
  const k = v as Partial<KeptRows> | null;
  return !!k && typeof k === "object" && typeof k.table === "string" && typeof k.many === "string" && typeof k.once === "string" && Number.isInteger(k.parts) && Number.isInteger(k.count);
};

/** The rows in storage. What names them is written last and taken away first, so a list that broke off is never read as a whole one. */
export class RowsStore {
  constructor(private kv: RowsKv) {}

  async keep(project: string, held: HeldRows): Promise<void> {
    for (const [n, part] of held.parts.entries()) await this.kv.set(`${PREFIX}${project}:${n}`, part);
    await this.kv.set(PREFIX + project, held.kept);
  }
  async read(project: string): Promise<HeldRows | null> {
    const kept = await this.kv.get(PREFIX + project);
    if (!isKept(kept)) return null;
    const parts = await Promise.all(Array.from({ length: kept.parts }, (_, n) => this.kv.get(`${PREFIX}${project}:${n}`)));
    return parts.every((p): p is Part => Array.isArray((p as Part | null)?.records) && Array.isArray((p as Part).at)) ? { kept, parts } : null;
  }
  async drop(project: string): Promise<void> {
    const kept = await this.kv.get(PREFIX + project);
    const away = (key: string) => (this.kv.delete ? this.kv.delete(key) : this.kv.set(key, null));
    if (!isKept(kept)) return;
    await away(PREFIX + project);
    for (let n = 0; n < kept.parts; n++) await away(`${PREFIX}${project}:${n}`);
  }
  /** The projects that still have rows waiting here. */
  async waiting(): Promise<string[]> {
    const keys = (await this.kv.list?.(PREFIX)) ?? [];
    return keys.map((k) => k.slice(PREFIX.length)).filter((k) => k && !k.includes(":"));
  }
}

/** When the rows were first shown. The same rows keep their time while the app is changed, so that they are known to be the same. */
const shownAt = new WeakMap<HeldRows, number>();

/** The rows as the preview's storage holds an app's records, by the table the page declares now. `most`: only the first ones. */
export function previewRows(html: string, held: HeldRows, most = Number.POSITIVE_INFINITY): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // In the order of the sheet, and all from before now.
  const from = shownAt.get(held) ?? Date.now() - held.kept.count - 60_000;
  shownAt.set(held, from);
  let n = 0;
  for (const [p, part] of held.parts.entries()) {
    const table = part.table ?? held.kept.table;
    for (const [i, r] of (n < most ? fitTo(html, table, part.records.slice(0, most - n)) ?? [] : []).entries()) {
      const id = held.kept.records ? givenId(held.kept.once, p, i + 1) : `row${n}`;
      out[`${RECORD_PREFIX}${table}:${id}`] = { ...r, id, createdAt: from + n, updatedAt: from + n };
      n++;
    }
  }
  return out;
}

export interface Brought { added: number; /** Rows that did not fit, by their number in the spreadsheet. */ left: RowNote[] }
export class RowsStop extends Error {}

/** `the app's own id` + the table: where the rows go. */
export const importAction = (appId: string, table: string): string => recordActionIds(namespaceOf(appId), table).import;

/**
 * Brings the rows into the installed app, a part at a time. Each part has a name of its own, and the app takes a name once, so this
 * can be called again after it broke off, by a second window at the same time, or after the app was added again: nothing comes in twice.
 */
export async function bringRows(draft: Pick<Draft, "id" | "app">, held: HeldRows, call: (action: string, input: unknown) => Promise<unknown>, more: (done: number) => void = () => {}, stopped: () => boolean = () => false): Promise<Brought> {
  const html = draft.app?.html ?? "";
  const { many, once } = held.kept;
  const lists = new Set(tablesOf(html).map((t) => t.name));
  const listOf = (part: Part) => part.table ?? held.kept.table;
  if (!held.parts.some((p) => lists.has(listOf(p)))) throw new Error(`The app has no list for these ${many} any more.`);
  const out: Brought = { added: 0, left: [] };
  let done = 0;
  for (const [n, part] of held.parts.entries()) {
    if (stopped()) throw new RowsStop("stopped");
    const table = listOf(part);
    if (!lists.has(table)) {
      out.left.push(...part.at.map((row) => ({ row, message: "The app has no list for it any more." })));
      continue;
    }
    const answer = (await call(importAction(draft.id, table), { records: fitTo(html, table, part.records), once: `${once}-${n}` })) as { added?: unknown; skipped?: unknown; problems?: unknown } | null;
    if (typeof answer?.added !== "number") throw new Error("The app did not say what it kept.");
    // Skipped: they came in before this broke off.
    out.added += answer.added + (typeof answer.skipped === "number" ? answer.skipped : 0);
    for (const p of Array.isArray(answer.problems) ? (answer.problems as { row?: unknown; message?: unknown }[]) : [])
      out.left.push({ row: part.at[Number(p.row) - 1] ?? Number(p.row), message: String(p.message ?? "") });
    done += part.records.length;
    more(done);
  }
  return out;
}

/** "1,498 members are in Members now." and what did not fit, in words. */
export function broughtWords(b: Brought, { many, records }: Pick<KeptRows, "many" | "records">, app: string): { text: string; sub?: string } {
  const n = (x: number) => x.toLocaleString();
  const first = b.left[0];
  return {
    text: b.added === 0 ? `None of the ${many} could be brought into ${app}` : `${n(b.added)} ${records ? "record" : "row"}${b.added === 1 ? " is" : "s are"} in ${app} now`,
    ...(first ? { sub: `${n(b.left.length)} did not fit and ${b.left.length === 1 ? "was" : "were"} left out. ${records ? "" : `Row ${first.row}: `}${first.message}` } : {}),
  };
}
