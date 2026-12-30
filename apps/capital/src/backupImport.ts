// Bringing a Capital backup in: what it would add, adding it in parts, and taking it back. Nothing that is here is changed: a
// record with the same id stays as it is. The worker checks every part again, whatever the window sent.
import { parseBackup, type Backup, type Row } from "./core";
import type { CapitalUndo } from "./undo";
import { cut } from "./words";

export const LISTS = ["hours", "backlog", "tasks", "reviews", "usualdays", "repeats", "projects"] as const;
export type List = (typeof LISTS)[number];
/** A value for each list. Usual days, repeating hours and projects came later, so a backup, or a note of one, may not have theirs. */
export type ByList<T> = Record<"hours" | "backlog" | "tasks" | "reviews", T> & Partial<Record<"usualdays" | "repeats" | "projects", T>>;
export type Counts = ByList<number>;
export const none = (): Counts => ({ hours: 0, backlog: 0, tasks: 0, reviews: 0 });
/** One more of a list. */
export const count = (c: Counts, l: List, by = 1): void => { if (by) c[l] = (c[l] ?? 0) + by; };
const noRows = (): { hours: never[]; backlog: never[]; tasks: never[]; reviews: never[] } => ({ hours: [], backlog: [], tasks: [], reviews: [] });
/** A list to add to, made when it is not there yet. */
const listOf = <T,>(rows: ByList<T[]>, l: List): T[] => (rows[l] ??= []);
export const total = (c: Counts): number => LISTS.reduce((n, l) => n + (c[l] ?? 0), 0);

export const BACKUP_BYTES_MAX = 20 * 1024 * 1024;
export const BACKUP_ROWS_MAX = 20_000;
/** One call to the worker takes 2 MB; a part stays well below it. */
const PART_CHARS = 400_000;
const ROW_CHARS_MAX = 200_000;
const LAST_KEY = "capital.backup.last";
const META_KEY = "capital.backup.metadata";

/** Why a record cannot be kept, or nothing. An id becomes part of a storage key, which takes 512 bytes. */
export const refused = (row: Row): string => (row.id.length > 100 || /\s/.test(row.id) ? "Its id is not one Capital can keep." : JSON.stringify(row).length > ROW_CHARS_MAX ? "It is too large." : "");

export const countWords = (c: Counts): string => {
  const said = [c.hours ? `${c.hours.toLocaleString()} ${c.hours === 1 ? "hour" : "hours"}` : "", c.backlog ? `${c.backlog.toLocaleString()} backlog ${c.backlog === 1 ? "item" : "items"}` : "", c.tasks ? `${c.tasks.toLocaleString()} Agent ${c.tasks === 1 ? "task" : "tasks"}` : "", c.reviews ? `${c.reviews.toLocaleString()} week ${c.reviews === 1 ? "review" : "reviews"}` : "",
    c.usualdays ? `${c.usualdays.toLocaleString()} usual ${c.usualdays === 1 ? "day" : "days"}` : "", c.repeats ? `${c.repeats.toLocaleString()} repeating ${c.repeats === 1 ? "hour" : "hours"}` : "", c.projects ? `${c.projects.toLocaleString()} ${c.projects === 1 ? "project" : "projects"}` : ""].filter(Boolean);
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : (said[0] ?? "nothing");
};

/** The text of a backup file, checked, in words for the person when it is not one. */
export function readBackup(text: string): Backup {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("This is not a Capital backup. Choose the file that “Save a backup” made."); }
  let backup: Backup;
  try { backup = parseBackup(value); } catch (e) {
    const why = e instanceof Error ? e.message : "";
    throw new Error(/^Unsupported/.test(why) ? "This is not a Capital backup. Choose the file that “Save a backup” made." : "This backup is damaged, so nothing was brought in.");
  }
  if (LISTS.reduce((n, l) => n + (backup[l]?.length ?? 0), 0) > BACKUP_ROWS_MAX) throw new Error(`This backup has more than ${BACKUP_ROWS_MAX.toLocaleString("en")} records, so it was not opened.`);
  return backup;
}

export interface BackupPlan { adds: ByList<Row[]>; here: Counts; left: { text: string; why: string }[] }

const nameOf = (row: Row): string => String(row.intention ?? row.title ?? row.name ?? row.id).slice(0, 80);

/** What the file would add to what is here. */
export function planBackup(file: Backup, here: Partial<Record<List, readonly Row[]>>): BackupPlan {
  const plan: BackupPlan = { adds: noRows(), here: none(), left: [] };
  for (const l of LISTS) {
    const ids = new Set((here[l] ?? []).map((r) => r.id));
    for (const row of file[l] ?? []) {
      const why = refused(row);
      if (why) plan.left.push({ text: nameOf(row), why });
      else if (ids.has(row.id)) count(plan.here, l);
      else listOf(plan.adds, l).push(row);
    }
  }
  return plan;
}

/** The records to add as backups small enough for one call each. What else the file holds goes with the first. */
export function partsOf(file: Backup, adds: ByList<Row[]>): Backup[] {
  const { hours: _h, backlog: _b, tasks: _t, reviews: _w, usualdays: _u, repeats: _r, projects: _p, ...rest } = file;
  const parts: Backup[] = [{ ...rest, version: 1, ...noRows() }];
  let size = 0;
  for (const l of LISTS) for (const row of adds[l] ?? []) {
    const n = JSON.stringify(row).length;
    if (size && size + n > PART_CHARS) { parts.push({ version: 1, ...noRows() }); size = 0; }
    listOf(parts.at(-1) as ByList<Row[]>, l).push(row);
    size += n;
  }
  return parts;
}

/** What the worker needs of storage. */
export interface Store {
  read(key: string): Promise<unknown>;
  write(key: string, value: unknown): Promise<void>;
  drop(key: string): Promise<void>;
  row(list: List, id: string): Promise<Row | null>;
  keep(list: List, row: Row): Promise<void>;
  remove(list: List, id: string): Promise<void>;
}

/** The last import, so that it can be taken back: each record it added, with the change stamp it came with. */
interface Last { id: string; at: number; name: string; rows: ByList<[id: string, stamp: string][]>; /** What was kept of earlier backups before it. */ before: unknown }
export interface LastSaid { id: string; at: number; name: string; count: Counts }

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const stampOf = (row: Row): string => (typeof row.updatedAt === "string" ? row.updatedAt : "");
const sizes = (rows: ByList<readonly unknown[]>): Counts => { const n = none(); for (const l of LISTS) count(n, l, rows[l]?.length ?? 0); return n; };
const lastOf = async (s: Store): Promise<Last | null> => {
  const v = obj(await s.read(LAST_KEY)), rows = obj(v?.rows);
  // One from before there were reviews, usual days, repeating hours or projects names none, and can still be taken back.
  return v && rows && typeof v.id === "string" && LISTS.every((l) => rows[l] === undefined || Array.isArray(rows[l])) ? ({ ...v, rows: { ...noRows(), ...rows } } as unknown as Last) : null;
};

export async function lastImport(s: Store): Promise<LastSaid | null> {
  const last = await lastOf(s);
  return last && { id: last.id, at: last.at, name: last.name, count: sizes(last.rows) };
}

export interface Added { imported: Counts; skipped: Counts; undo?: CapitalUndo }

/** One part of an import. The parts of one import share `batch`; only the first answers with the way back, which is for all of them. */
export async function addPart(s: Store, part: Backup, o: { batch: string; name: string; now: number; workspace: unknown }): Promise<Added> {
  const { hours: _h, backlog: _b, tasks: _t, reviews: _w, usualdays: _u, repeats: _r, projects: _p, version: _v, exportedAt: _e, ...rest } = part;
  const held = await lastOf(s), before = await s.read(META_KEY), first = held?.id !== o.batch;
  const last: Last = first || !held ? { id: o.batch, at: o.now, name: cut(o.name.replace(/\s+/g, " ").trim(), 120), rows: noRows(), before: before ?? null } : held;
  const fresh: [List, Row][] = [], skipped = none();
  for (const l of LISTS) for (const row of part[l] ?? []) {
    if (refused(row) || (await s.row(l, row.id))) { count(skipped, l); continue; }
    fresh.push([l, row]);
    listOf(last.rows, l).push([row.id, stampOf(row)]);
  }
  if (!fresh.length && first) return { imported: none(), skipped };
  // The note comes first, so an import that stops part way can still be taken back.
  await s.write(LAST_KEY, last);
  if (Object.keys(rest).length) await s.write(META_KEY, { ...rest, ...(obj(before) ?? {}) });
  const imported = none();
  for (const [l, row] of fresh) { await s.keep(l, row); count(imported, l); }
  const input = { id: o.batch, ...(typeof o.workspace === "string" ? { expectedWorkspace: o.workspace } : {}) };
  return { imported, skipped, ...(first ? { undo: { action: "capital.backup.undo.v1", input, title: "Take back the imported backup" } } : {}) };
}

/** Takes back everything the last import added, except what was changed or closed since. */
export async function undoImport(s: Store, id: string): Promise<{ restored: boolean; removed: number; kept: number; message: string }> {
  const last = await lastOf(s);
  if (!last || last.id !== id) return { restored: false, removed: 0, kept: 0, message: "That import can no longer be taken back." };
  let removed = 0, kept = 0;
  for (const l of LISTS) for (const [rowId, stamp] of last.rows[l] ?? []) {
    const row = await s.row(l, rowId);
    if (!row) continue;
    if (stampOf(row) !== stamp) { kept++; continue; }
    await s.remove(l, rowId);
    removed++;
  }
  if (last.before === null) await s.drop(META_KEY); else await s.write(META_KEY, last.before);
  await s.drop(LAST_KEY);
  const stay = kept ? ` ${kept === 1 ? "1 you have changed since stays." : `${kept.toLocaleString()} you have changed since stay.`}` : "";
  return { restored: true, removed, kept, message: `Took back ${removed.toLocaleString()} ${removed === 1 ? "record" : "records"}.${stay}` };
}
