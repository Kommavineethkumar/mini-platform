// Which column points to which table. A database may say so (a foreign key). Many do not, and then the names often do:
// `customer_id` next to a table `customers`. Such a guess counts only once the values have been looked at too. Pure.
import type { DbCell, DbCondition, DbKey, DbTable } from "@mini/types";

export interface Link { from: string; column: string; to: string; key: string; /** Worked out from names and values, not declared. */ guess: boolean }

const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const tableNamed = (tables: readonly DbTable[], name: string): DbTable | undefined => tables.find((t) => t.name === name) ?? tables.find((t) => same(t.name, name));
/** The one column that is the primary key. */
export const keyOf = (t: DbTable): string | null => { const key = t.columns.filter((c) => c.key); return key.length === 1 ? key[0]?.name ?? null : null; };

export function declaredLinks(tables: readonly DbTable[]): Link[] {
  return tables.flatMap((t) => t.links.flatMap((l) => {
    // A key of several columns has no one cell to press.
    if (l.columns.length !== 1) return [];
    const to = tableNamed(tables, l.table), key = l.to[0] ?? (to && keyOf(to));
    return to && key ? [{ from: t.name, column: l.columns[0] as string, to: to.name, key, guess: false }] : [];
  }));
}

/** `customer_id`, `customerId`, `customer_uuid` → "customer". */
function stem(column: string): string | null {
  const m = /^(.+?)(?:_(?:id|uuid|guid|pk|fk|key)|(?:Id|ID|Uuid|UUID|Guid))$/i.exec(column);
  // Without a line under it, only a capital tells `customerId` from `paid`.
  return m?.[1] && (/_[a-z]+$/i.test(column) || /(?:Id|ID|Uuid|UUID|Guid)$/.test(column)) ? plain(m[1]) : null;
}
const many = (s: string): string[] => [s, `${s}s`, `${s}es`, ...(s.endsWith("y") ? [`${s.slice(0, -1)}ies`] : []), ...(s === "person" ? ["people"] : []), ...(s === "child" ? ["children"] : [])];
const family = (type: string): string => (/INT/i.test(type) ? "number" : /CHAR|TEXT|CLOB|UUID/i.test(type) ? "text" : "");

/** Columns whose name is that of another table's key, where nothing is declared. Each still has to be checked (`checkSql`). */
export function likelyLinks(tables: readonly DbTable[]): Link[] {
  const told = new Set(tables.flatMap((t) => t.links.flatMap((l) => l.columns.map((c) => `${t.name}\0${c.toLowerCase()}`))));
  const own = tables.filter((t) => t.kind === "table" && !t.name.toLowerCase().startsWith("sqlite_"));
  return own.flatMap((t) => t.columns.flatMap((c) => {
    if (told.has(`${t.name}\0${c.name.toLowerCase()}`)) return [];
    const base = stem(c.name);
    if (!base) return [];
    const names = many(base), exact = own.filter((o) => names.includes(plain(o.name)));
    // `app_customers` for `customer_id`, when only one table ends so.
    const ends = exact.length ? exact : own.filter((o) => names.some((n) => new RegExp(`[_.\\- ]${n}$`).test(o.name.toLowerCase())));
    const to = base === "parent" && !ends.length ? t : ends.length === 1 ? ends[0] : undefined, key = to && keyOf(to);
    if (!to || !key || (to === t && same(key, c.name))) return [];
    const a = family(c.type), b = family(to.columns.find((x) => x.name === key)?.type ?? "");
    return a && b && a !== b ? [] : [{ from: t.name, column: c.name, to: to.name, key, guess: true }];
  }));
}

export const quoteName = (name: string): string => `"${name.replaceAll('"', '""')}"`;
/** How many of up to 200 different values of the column there are, and how many of them are keys of the other table. */
export function checkSql(l: Link): string {
  const c = quoteName(l.column);
  return `SELECT count(*), coalesce(sum(EXISTS (SELECT 1 FROM ${quoteName(l.to)} AS o WHERE o.${quoteName(l.key)} = s.v)), 0) FROM (SELECT DISTINCT v FROM (SELECT ${c} AS v FROM ${quoteName(l.from)} WHERE ${c} IS NOT NULL LIMIT 5000) LIMIT 200) AS s`;
}
/** A row or two may have been deleted; more than that and the names only look alike. */
export const holdsTrue = (found: number, matched: number): boolean => found > 0 && matched >= found * 0.95;

/** The condition that finds rows by a value from a cell. Null for what cannot be looked up. */
export function equals(column: string, value: DbCell): DbCondition | null {
  if (value === null) return { column, is: "empty" };
  if (typeof value === "object") return "int" in value ? { column, is: "equals", value } : null;
  return { column, is: "equals", value };
}

// ---------------------------------------------------------------------------------------------- what a row is called

const NAMES = ["name", "title", "fullname", "displayname", "label", "email", "username", "login", "subject", "sku", "slug", "code", "number", "url", "host", "path", "key"];
/** The columns that say what a row is to a person: a name before an address, an address before a code. */
export function nameColumns(columns: readonly string[]): number[] {
  const all = columns.map(plain), first = all.findIndex((c) => c === "firstname" || c === "givenname"), last = all.findIndex((c) => c === "lastname" || c === "surname" || c === "familyname");
  for (const n of NAMES.slice(0, 2)) { const i = all.indexOf(n); if (i >= 0) return [i]; }
  if (first >= 0) return last >= 0 ? [first, last] : [first];
  for (const n of NAMES.slice(2)) { const i = all.indexOf(n); if (i >= 0) return [i]; }
  const ending = all.findIndex((c, i) => /(?:_name|Name|_title|Title)$/.test(columns[i] ?? "") && !/file|host|table|class|type/.test(c));
  return ending >= 0 ? [ending] : [];
}
export function nameOf(columns: readonly string[], row: readonly DbCell[]): string {
  const text = nameColumns(columns).map((i) => row[i]).filter((v): v is string | number => typeof v === "string" || typeof v === "number").join(" ").trim().replace(/\s+/g, " ");
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}
/** "17", or "tea, 3" for a key of several columns. */
export function keyWords(key: DbKey | undefined, columns: readonly string[], row: readonly DbCell[], table: DbTable | undefined): string {
  const own = table ? table.columns.filter((c) => c.key).sort((a, b) => (a.key ?? 0) - (b.key ?? 0)).map((c) => row[columns.indexOf(c.name)]) : [];
  const said = own.filter((v): v is string | number => typeof v === "string" || typeof v === "number").map(String).join(", ");
  const text = said || (key && "row" in key ? key.row : "");
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

/** "customers" → "customer": for one row of it. Only the plain English endings. */
export function oneOf(table: string): string {
  if (/ies$/i.test(table) && table.length > 4) return `${table.slice(0, -3)}y`;
  if (/(?:ss|us|is)$/i.test(table) || !/s$/i.test(table)) return table;
  return /(?:ch|sh|x|ss)es$/i.test(table) ? table.slice(0, -2) : table.slice(0, -1);
}
