// A table from a command's output on its way out of Terminal: its secrets covered, and written as a CSV file for Tables, as text that
// pastes into any sheet, or as Markdown for a note. Pure: no DOM, no SDK.
import type { CmdEntry } from "../cmdLog";
import { COVERED, coverText, plainText } from "../commandShare";
import type { RunTable } from "./runTable";

/** What Files writes in one go. */
export const FILE_BYTES = 2_000_000;

/** Excel reads a file without this mark as if it were written in another alphabet. */
const BOM = "\ufeff";

// ------------------------------------------------------------------ secrets

/** A name as the rules for secrets know it: "API key" → "API_key". */
const nameOf = (s: string): string => s.trim().replace(/^["'`]|["'`]?\s*:?$/g, "").replace(/[^\w.-]+/g, "_");
/** Is a value that looks random a secret when it stands after this name? */
const namesSecret = (name: string): boolean => /^[A-Za-z_]/.test(name) && coverText(`${name}: Xk29fJa0sL3kfQ9dkf7Z`).n > 0;
const afterName = (name: string, cell: string): boolean => cell !== "" && coverText(`${name}: ${cell}`).n > 0;

/** Every value that looks like a secret covered, also one that only its heading ("password") or the name beside it gives away. */
export function coverTable(t: RunTable): { table: RunTable; covered: number } {
  let covered = 0;
  const heads = t.headers.map((h) => { const name = nameOf(h); return namesSecret(name) ? name : null; });
  /** Names beside values, as a list of settings has them. */
  const beside = t.headers.map((h, k) => k > 0 && (t.headers.length === 2 || /^(?:value|val|data|content)$/i.test(h.trim())));
  const cover = (cell: string, row: readonly string[], k: number): string => {
    const own = coverText(cell);
    if (own.n) { covered += own.n; return own.text; }
    const head = heads[k], name = beside[k] ? nameOf(row[k - 1] ?? "") : "";
    if ((head && afterName(head, cell)) || (name && /^[A-Za-z_][\w.-]{1,99}$/.test(name) && namesSecret(name) && afterName(name, cell))) { covered++; return COVERED; }
    return cell;
  };
  const headers = t.headers.map((h) => { const c = coverText(h); covered += c.n; return c.text; });
  return { table: { ...t, headers, rows: t.rows.map((row) => row.map((cell, k) => (cell.length < 2 ? cell : cover(cell, row, k)))) }, covered };
}

/** "2 values that look like secrets were covered", or null. */
export const coveredWords = (n: number): string | null => (n > 0 ? `${n.toLocaleString("en-US")} ${n === 1 ? "value that looks like a secret was" : "values that look like secrets were"} covered` : null);

// ------------------------------------------------------------------ as text

/** Text that a spreadsheet app would take for a formula is written as plain words. */
const FORMULA = /^[=@\t\r]|^[+-](?![\d.,\p{Sc} ]|-*$)/u;
/** `-rw-r--r--` starts like one, and is what `ls` prints for every file. */
const MODE = /^[-dlbcpsD][-rwxsStT]{9}[.+@]?$/;
const plain = (s: string): string => (FORMULA.test(s) && !MODE.test(s) ? `'${s}` : s);
const quoted = (s: string): string => (/[",;\r\n\t]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
const all = (t: RunTable): string[][] => [t.headers, ...t.rows].map((row) => row.map((c) => plain(plainText(c))));

export const csvOf = (t: RunTable): string => BOM + all(t).map((row) => `${row.map(quoted).join(",")}\r\n`).join("");
/** Tabs between cells and a line for each row: what a sheet takes from the clipboard. */
export const tsvOf = (t: RunTable): string => all(t).map((row) => row.map((c) => c.replace(/[\t\n]+/g, " ")).join("\t")).join("\n");

/** Marks that a note would draw instead of showing them stand in a code span. */
const MARKS = /[*~`[\]#]|(?<!\w)_|_(?!\w)/;
function mdCell(s: string): string {
  const text = plainText(s).replace(/\s*\n\s*/g, " ").trim();
  const run = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)), tick = "`".repeat(run + 1), pad = /^`|`$/.test(text) ? " " : "";
  return (MARKS.test(text) ? `${tick}${pad}${text}${pad}${tick}` : text).replaceAll("|", "\\|");
}
/** At most `most` rows. */
export function markdownOf(t: RunTable, most: number): string {
  const row = (cells: readonly string[]) => `| ${cells.map(mdCell).join(" | ")} |`;
  return [row(t.headers), `|${" --- |".repeat(t.headers.length)}`, ...t.rows.slice(0, most).map(row)].join("\n");
}

// ------------------------------------------------------------------ names

const NAME_MAX = 40;

/** "3:14 PM", in the person's own clock. */
export const clockWords = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ");
export const dayWords = (at: number): string => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" }).replace(/\s+/g, " ");

/** The covered command on one line, or null when it is not told. */
export function commandLine(e: Pick<CmdEntry, "command">): string | null {
  const text = e.command === null ? "" : coverText(plainText(e.command)).text.replace(/\s+/g, " ").trim();
  return text || null;
}

/** "docker ps, Dec 24 3.14 PM.csv": a name that every computer takes. */
export function tableFileName(e: Pick<CmdEntry, "command" | "endedAt">, now: number): string {
  const safe = (s: string) => s.replace(/[\p{Cc}\p{Cf}<>:"|?*\\/]+/gu, " ").replace(/\s+/g, " ").trim();
  // "./list" and "../data": the dots of a path say nothing once its slashes are gone.
  const words = safe(safe((commandLine(e) ?? "").replaceAll(COVERED, " ")).replace(/(?<=^|\s)[.~-]+(?=\s|$)/g, " ")).replace(/^[.\-~\s]+/, "");
  let name = [...words].slice(0, NAME_MAX).join("");
  // Not the half of a word, when that leaves enough to know it by.
  if (name.length < words.length && !/\s/.test([...words][NAME_MAX] ?? " ") && name.lastIndexOf(" ") > NAME_MAX / 3) name = name.slice(0, name.lastIndexOf(" "));
  const at = e.endedAt ?? now, when = safe(`${dayWords(at)} ${clockWords(at).replaceAll(":", ".")}`);
  return `${name.replace(/[\s.,;-]+$/, "") || "Table"}, ${when}.csv`;
}
/** The same name again when it is taken: "… 2.csv". */
export const another = (name: string, n: number): string => (n < 2 ? name : name.replace(/\.csv$/, ` ${n}.csv`));
