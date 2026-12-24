// The sentences of the database view, and which tables a person came for. Pure.
import type { DbChanges, DbRowChange, DbTable, DbTableChange } from "@mini/types";
import { count, plural } from "../logs/model";
import { raw } from "./cells";

/** What a framework or the system keeps for itself. */
const OWN = new Set(["android_metadata", "room_master_table", "schema_migrations", "ar_internal_metadata", "alembic_version", "django_migrations", "django_content_type", "_prisma_migrations", "__drizzle_migrations", "__efmigrationshistory", "knex_migrations", "knex_migrations_lock", "flyway_schema_history", "goose_db_version", "_sqlx_migrations", "__diesel_schema_migrations", "z_metadata", "z_modelcache", "z_primarykey"]);
export const isInside = (t: DbTable): boolean => t.kind === "shadow" || /^(?:sqlite_|_cf_)/i.test(t.name) || OWN.has(t.name.toLowerCase());

export function sorted(tables: readonly DbTable[]): { main: DbTable[]; views: DbTable[]; inside: DbTable[] } {
  const rest = tables.filter((t) => !isInside(t));
  return { main: rest.filter((t) => t.kind !== "view"), views: rest.filter((t) => t.kind === "view"), inside: tables.filter(isInside) };
}
export const rowsWords = (t: Pick<DbTable, "rows" | "kind" | "trouble">): string => (t.trouble ? "cannot be read" : t.rows === null ? (t.kind === "view" ? "view" : "many rows") : plural(t.rows, "row"));

/** "a", "a and b", "a, b and c". */
export const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/** "3 added, 1 changed", of one table. */
export function changeWords(t: DbTableChange): string {
  if (t.status === "tooLarge") return "not compared";
  if (t.status === "unreadable") return "cannot be read";
  const parts = [t.added ? `${count(t.added)} added` : "", t.changed ? `${count(t.changed)} changed` : "", t.removed ? `${count(t.removed)} removed` : ""].filter(Boolean);
  const what = t.status === "new" ? "new table" : t.status === "gone" ? "table removed" : "";
  const shape = t.status === "changed" && (t.columnsAdded?.length || t.columnsRemoved?.length) ? "other columns" : "";
  return [what, listed(parts), shape].filter(Boolean).join(", ") || "no rows";
}
/** "3 rows added, 1 changed and 2 removed". The first says that they are rows. */
export function headline(c: DbChanges): string {
  const sum = (k: "added" | "changed" | "removed") => c.tables.reduce((n, t) => n + (t[k] ?? 0), 0);
  const parts = ([["added", sum("added")], ["changed", sum("changed")], ["removed", sum("removed")]] as const).filter(([, n]) => n > 0).map(([k, n], i) => (i ? `${count(n)} ${k}` : `${plural(n, "row")} ${k}`));
  if (parts.length) return listed(parts);
  return c.tables.some((t) => t.status === "tooLarge" || t.status === "unreadable") ? "No change found in what could be compared" : c.tables.length ? "The tables themselves changed, their rows did not" : "Nothing changed";
}
/** Why a table was not compared, with what is known all the same. */
export function notCompared(t: DbTableChange): string {
  if (t.status === "unreadable") return t.trouble ?? "Part of this table could not be read.";
  const why = t.columnsAdded || t.columnsRemoved ? "Its key is another one now, so its rows cannot be matched." : "It is too large to compare row by row.";
  if (t.before === null || t.after === null) return why;
  const by = t.after - t.before;
  return `${why} It has ${by ? `${plural(Math.abs(by), "row")} ${by > 0 ? "more" : "fewer"} than before` : "as many rows as before"}.`;
}
export const untold = (t: DbTableChange): number => (t.added ?? 0) + (t.changed ?? 0) + (t.removed ?? 0) - (t.rows?.length ?? 0);

/** What a row is called in a list of changes: its key. */
export const changeKey = (r: DbRowChange): string => ("row" in r.key ? r.key.row : r.key.key.map(raw).join(", "));

/** All of it as text, for a bug report. */
export function changesText(name: string, from: string, to: string, c: DbChanges): string {
  const out = [`What changed in ${name} between ${from} and ${to}`, headline(c), ""];
  for (const t of c.tables) {
    out.push(`${t.name}: ${changeWords(t)}`);
    if (t.status === "tooLarge" || t.status === "unreadable") out.push(`  ${notCompared(t)}`);
    for (const r of t.rows ?? []) {
      const cells = t.columns ?? [], at = r.after ?? r.before ?? [];
      const said = r.change === "changed" ? (r.cells ?? []).map((i) => `${cells[i]}: ${raw(r.before?.[i] ?? null) || "no value"} → ${raw(r.after?.[i] ?? null) || "no value"}`) : cells.map((n, i) => [n, raw(at[i] ?? null)] as const).filter(([, v]) => v).map(([n, v]) => `${n}: ${v}`);
      out.push(`  ${r.change === "added" ? "+" : r.change === "removed" ? "-" : "~"} ${changeKey(r)}  ${said.join(", ").replace(/\s+/g, " ")}`);
    }
    if (untold(t) > 0) out.push(`  and ${plural(untold(t), "more row")}`);
    out.push("");
  }
  return out.join("\n").trimEnd();
}
