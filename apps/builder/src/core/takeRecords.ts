// The records that go along with a copy of an app (docs/design/builder-carry.md, "With its records"). Mini's own window reads them with
// the person's own access and hands them over as the app keeps them; here they are read as the page reads them, and what does not belong
// in a copy is left out: files, who added a record and when, and what the page does not declare. They wait beside the copy as the rows
// of a spreadsheet do (keptRows.ts). Pure.
import { mayCopyTo } from "@mini/types/placeCopy";
import type { Context } from "@mini/types";
import { ARCHIVED } from "@mini/types/archivedRecords";
import { STEP_KEY } from "@mini/types/recordSteps";
import { RECORD_LIMITS, recordTools, tablesOf, type TableField } from "./app/records";
import { cutUp, givenId, type HeldRows, holdRecords, KEEP_MAX, type Part } from "./keptRows";

/** What was not kept of the records: files, and values that the page has no place for. */
export interface TakenRecords { count: number; files: number; odd: number }
interface Row { table: string; id: string; values: Record<string, unknown>; /** Links to other records that come along: the field, and whose it is. */ links: [string, Row][]; level: number }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Whether records of one workspace may be kept in the other. `near`: it is the same one, so what they say of other apps' records still holds. */
export function mayTakeRecords(raw: unknown, here: Context | undefined): { ok: boolean; near: boolean } {
  const of = isObj(raw) && typeof raw.workspace === "string" ? { workspace: raw.workspace, ...(typeof raw.account === "string" ? { account: raw.account } : {}), ...(typeof raw.org === "string" ? { org: raw.org } : {}) } : null;
  const may = mayCopyTo(of, here);
  return { ok: may !== "organisation", near: may === "same" };
}

/**
 * What stands beside the fields and is of the record itself: its number, that it is archived, its steps, its place in the list and a
 * pin. Not who archived it or did a step, as with who added it. Only a copy may say these (records.ts, the import action).
 */
function beside(r: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}, bare = (v: unknown) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "by")) : v);
  for (const [k, v] of Object.entries(r)) if (k === ARCHIVED || k.startsWith(STEP_KEY) || k === "~:no" || k === "~:at" || k === "~:pin") if (v) out[k] = bare(v);
  return out;
}

/**
 * The records in parts, in an order in which each can go into the app: what a record links to is in a part before it. Null: more than
 * Builder keeps. Two records that name each other lose one of the two links, since neither could come first.
 */
export function recordsFor(html: string, raw: unknown, once: string, near: boolean): { held: HeldRows | null; taken: TakenRecords } | null {
  const tables = tablesOf(html), tools = recordTools(RECORD_LIMITS), taken: TakenRecords = { count: 0, files: 0, odd: 0 };
  const rows: Row[] = [], byId = new Map<string, Row>(), wants = new Map<Row, [string, string][]>();
  for (const spec of tables) {
    const given = (Array.isArray(raw) ? raw : []).find((g) => isObj(g) && g.table === spec.name) as { rows?: unknown } | undefined;
    const read = (Array.isArray(given?.rows) ? given.rows : []).flatMap((r) => { const v = isObj(r) && r.demo !== true ? tools.read(spec, r) : null; return v ? [v] : []; }).sort(tools.order).slice(0, RECORD_LIMITS.rows);
    for (const r of read) {
      const row: Row = { table: spec.name, id: r.id, values: beside(r), links: [], level: -1 }, links: [string, string][] = [];
      for (const f of spec.fields) {
        const v = r[f.name];
        if (f.works || tools.blank(v)) continue;
        if (f.type === "file") taken.files += Array.isArray(v) ? v.length : 1;
        else if (f.type === "link") links.push([f.name, `${f.table}/${String(v)}`]);
        else {
          const kept = fieldValue(f, v);
          if (kept === undefined) taken.odd++;
          else row.values[f.name] = kept;
        }
      }
      rows.push(row);
      byId.set(`${spec.name}/${r.id}`, row);
      wants.set(row, links);
    }
  }
  function fieldValue(f: TableField, v: unknown): unknown {
    // In another workspace the other app's record is not there. Its name still says which one was meant.
    const said = f.type === "record" && !near ? { name: isObj(v) ? v.name : v } : v;
    try { return tools.value(tables, f, said, () => []); } catch { return undefined; }
  }
  const names = new Map<Row, Row[]>(), open = new Map<Row, number>();
  for (const [row, links] of wants) {
    for (const [field, key] of links) {
      const to = byId.get(key);
      // The record it named is gone, or it names itself.
      if (!to || to === row) taken.odd++;
      else { row.links.push([field, to]); names.set(to, [...(names.get(to) ?? []), row]); }
    }
    open.set(row, row.links.length);
  }
  let ready = rows.filter((r) => open.get(r) === 0), level = 0, left = rows.length, at = 0;
  while (left > 0) {
    if (ready.length === 0) {
      // Every one that is left waits for another one: the oldest goes first, without the links that nothing can fulfil yet.
      while (at < rows.length && rows[at]?.level !== -1) at++;
      const first = rows[at] as Row, kept = first.links.filter(([, to]) => to.level !== -1);
      taken.odd += first.links.length - kept.length;
      first.links = kept;
      ready = [first];
    }
    for (const r of ready) r.level = level;
    left -= ready.length;
    const next: Row[] = [];
    for (const r of ready) for (const n of names.get(r) ?? []) {
      const waits = (open.get(n) ?? 0) - 1;
      open.set(n, waits);
      if (waits === 0 && n.level === -1) next.push(n);
    }
    ready = next;
    level++;
  }
  taken.count = rows.length;
  if (rows.length === 0) return { held: null, taken };
  const order = new Map(tables.map((t, i) => [t.name, i]));
  const groups = new Map<string, Row[]>();
  for (const r of rows) { const k = `${r.level}/${r.table}`, g = groups.get(k); if (g) g.push(r); else groups.set(k, [r]); }
  const parts: Part[] = [], finals = new Map<Row, string>();
  let bytes = 0;
  for (const g of [...groups.values()].sort((a, b) => (a[0]?.level ?? 0) - (b[0]?.level ?? 0) || (order.get(a[0]?.table ?? "") ?? 0) - (order.get(b[0]?.table ?? "") ?? 0))) {
    const cut = cutUp({ records: g.map((r) => ({ ...r.values, ...Object.fromEntries(r.links.map(([f, to]) => [f, finals.get(to)])) })), at: [] });
    if (!cut) return null;
    let i = 0;
    for (const { part, bytes: size } of cut) {
      for (let n = 1; n <= part.records.length; n++) finals.set(g[i++] as Row, givenId(once, parts.length, n));
      bytes += size;
      parts.push({ ...part, table: g[0]?.table ?? "" });
    }
  }
  return bytes > KEEP_MAX ? null : { held: holdRecords(parts, once), taken };
}
