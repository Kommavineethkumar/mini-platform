// The "Export hours as CSV" file: readable columns first, every other field after, quoted per RFC 4180, and safe to open
// in a spreadsheet (a text cell that starts like a formula is kept as text).
import type { Row } from "./core";

const FIRST = ["date", "startTime", "intention", "category", "workMode", "status", "expectedOutput", "output"];
const FORMULA = /^[=+\-@\t\r]/;

function cell(value: unknown): string {
  let text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (typeof value === "string" && FORMULA.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

/** Every field of every hour; the planning columns lead, the rest follow in first-seen order. Rows end with CRLF. */
export function hoursToCsv(hours: Row[]): string {
  const seen = Array.from(new Set(hours.flatMap((row) => Object.keys(row))));
  const fields = [...FIRST.filter((f) => seen.includes(f)), ...seen.filter((f) => !FIRST.includes(f))];
  // A byte-order mark so a spreadsheet reads accents and dashes as UTF-8.
  return `\uFEFF${[fields.map(cell).join(","), ...hours.map((row) => fields.map((f) => cell(row[f])).join(","))].join("\r\n")}`;
}
