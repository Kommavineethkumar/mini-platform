// How a value of a database reads to a person: dates kept as numbers become dates, 0 and 1 of a yes/no column become words, and
// what is not there says so. Pure.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import type { DbCell, DbColumn } from "@mini/types";
import { count, sizeWords } from "../logs/model";

/** What nearly every value of a column is. `unit` is how a date is kept. */
export type Look = { is: "text" | "number" | "yesno" } | { is: "date"; unit: Unit };
/** Since 1970 in seconds, ms, µs and ns; Apple's seconds since 2001; Chrome's µs since 1601. */
type Unit = "s" | "ms" | "us" | "ns" | "apple" | "chrome";

const words = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const TIMES = new Set(["at", "on", "time", "date", "datetime", "ts", "timestamp", "utc", "created", "updated", "modified", "changed", "deleted", "expires", "expiry", "expiration", "visited", "seen", "since", "until", "when", "start", "end", "started", "ended", "due", "sent", "received", "paid", "shipped", "synced"]);
/** Between 1990 and 2100, which no count or price of a column with such a name is likely to be all the time. */
const RANGES: [Unit, number, number][] = [["s", 6.3e8, 4.1e9], ["ms", 6.3e11, 4.1e12], ["us", 6.3e14, 4.1e15], ["ns", 6.3e17, 4.1e18], ["chrome", 1.22e16, 1.58e16]];
export const asNumber = (cell: DbCell): number | null => typeof cell === "number" ? cell : cell !== null && typeof cell === "object" && "int" in cell ? Number(cell.int) : null;

export function lookOf(column: Pick<DbColumn, "name" | "type">, values: readonly DbCell[]): Look {
  const there = values.filter((v) => v !== null), numbers = there.map(asNumber), type = column.type.toUpperCase();
  if (!there.length) return { is: /INT|REAL|NUM|DEC|FLOA|DOUB/.test(type) ? "number" : "text" };
  if (numbers.some((n) => n === null)) return { is: "text" };
  const all = numbers as number[], parts = words(column.name);
  if (all.every((n) => n === 0 || n === 1) && (type.startsWith("BOOL") || /^(?:is|has|can|should|was|did|allow|allows)$/.test(parts[0] ?? "") || /^(?:enabled|disabled|active|deleted|archived|hidden|visible|done|completed|verified|locked|read|starred|pinned|paid|default|public|private)$/.test(parts.at(-1) ?? ""))) return { is: "yesno" };
  // 0 stands for "never" in many of these columns: it is let through, and shown as it is.
  const set = all.filter((n) => n !== 0);
  if (set.length && (parts.some((p) => TIMES.has(p)) || /DATE|TIME/.test(type))) {
    // Core Data calls its columns ZCREATIONDATE and its type TIMESTAMP, and counts from 2001.
    if (/^Z[A-Z]/.test(column.name) && set.every((n) => n > 3e7 && n < 3.2e9)) return { is: "date", unit: "apple" };
    for (const [unit, from, to] of RANGES) if (set.every((n) => n >= from && n < to)) return { is: "date", unit };
  }
  return { is: "number" };
}

/** Ms since 1970. */
export function timeOf(n: number, unit: Unit): number {
  switch (unit) {
    case "s": return n * 1000;
    case "ms": return n;
    case "us": return n / 1000;
    case "ns": return n / 1e6;
    case "apple": return (n + 978_307_200) * 1000;
    case "chrome": return n / 1000 - 11_644_473_600_000;
  }
}
const two = (n: number): string => String(n).padStart(2, "0");
/** "4 Mar 2026, 09:05", or "Mar 4, 2026, 09:05" where the person writes it so; with its seconds when `exact`. */
export function momentOf(ms: number, exact = false): string {
  const d = new Date(ms);
  return `${sayDate(d.getDate(), SHORT_MONTHS[d.getMonth()] ?? "", d.getFullYear())}, ${two(d.getHours())}:${two(d.getMinutes())}${exact ? `:${two(d.getSeconds())}` : ""}`;
}

export interface Shown {
  text: string;
  /** "none": nothing is there. "quiet": Mini's words about the value, not the value. */
  tone?: "none" | "quiet";
  /** What is kept, where that is not what shows. */
  kept?: string;
  picture?: string;
}

export const pictureUrl = (cell: DbCell): string | undefined => (cell !== null && typeof cell === "object" && "blob" in cell && cell.data && cell.type?.startsWith("image/") ? `data:${cell.type};base64,${cell.data}` : undefined);
const PICTURES: Record<string, string> = { "image/png": "PNG picture", "image/jpeg": "JPEG picture", "image/gif": "GIF picture", "image/webp": "WebP picture" };

export function show(cell: DbCell, look: Look = { is: "text" }, exact = false): Shown {
  if (cell === null) return { text: exact ? "No value" : "–", tone: "none", kept: "NULL" };
  if (typeof cell === "string") return cell === "" ? { text: exact ? "Empty text" : "empty", tone: "none", kept: "Text with nothing in it" } : { text: cell };
  const n = asNumber(cell);
  if (n !== null) {
    const kept = raw(cell);
    if (look.is === "yesno") return { text: n ? "Yes" : "No", kept };
    if (look.is === "date" && n !== 0) return { text: momentOf(timeOf(n, look.unit), exact), kept };
    return { text: kept };
  }
  if (typeof cell === "number" || "int" in cell) return { text: raw(cell) };
  if ("real" in cell) return { text: cell.real === "Infinity" ? "Infinity" : "-Infinity" };
  if ("text" in cell) return { text: `${cell.from ? "… " : ""}${cell.text}…`, kept: cell.text ? undefined : sizeWords(cell.size) };
  return { text: `${PICTURES[cell.type ?? ""] ?? "Bytes"}, ${sizeWords(cell.blob)}`, tone: "quiet", picture: pictureUrl(cell) };
}

/** The value as a program would write it: for copying, and for a file. Bytes have no text. */
export function raw(cell: DbCell): string {
  if (cell === null) return "";
  if (typeof cell !== "object") return String(cell);
  if ("int" in cell) return cell.int;
  if ("real" in cell) return cell.real;
  if ("text" in cell) return `${cell.text}…`;
  return `(${count(cell.blob)} bytes)`;
}
export const isCut = (cell: DbCell): boolean => cell !== null && typeof cell === "object" && (("text" in cell) || ("blob" in cell));

/** Text that is a JSON object or list, and not only one that begins like it. */
export function isJson(text: string): boolean {
  if (!/^\s*[[{]/.test(text) || !/[\]}]\s*$/.test(text)) return false;
  try { return typeof JSON.parse(text) === "object"; } catch { return false; }
}

// ---------------------------------------------------------------------------------------------- copying

const quoted = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
export const toCsv = (columns: readonly string[], rows: readonly (readonly DbCell[])[]): string => [columns.map(quoted), ...rows.map((r) => r.map((c) => quoted(raw(c))))].map((l) => l.join(",")).join("\r\n");
/** A list of objects. A second column of the same name gets a number, or it would take the place of the first. */
export function toJson(columns: readonly string[], rows: readonly (readonly DbCell[])[]): string {
  const seen = new Map<string, number>();
  const names = columns.map((c) => { const n = (seen.get(c) ?? 0) + 1; seen.set(c, n); return n > 1 ? `${c} ${n}` : c; });
  const value = (c: DbCell) => (c === null || typeof c !== "object" ? c : raw(c));
  return JSON.stringify(rows.map((r) => Object.fromEntries(names.map((n, i) => [n, value(r[i] ?? null)]))), null, 2);
}
/** Cells with tabs between them, as a spreadsheet takes them. */
export const toTabs = (rows: readonly (readonly DbCell[])[]): string => rows.map((r) => r.map((c) => raw(c).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
