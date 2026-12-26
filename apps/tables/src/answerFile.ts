// An answer as a small CSV file of its own, beside the table it came from: its name and what is in it. Pure.
import type { Answer, Sheet } from "@mini/tables";
import { answerTable, answerTitle } from "./parts";
import { copyName, inBytes } from "./policy";

/** Excel reads a file without this mark as if it were written in another alphabet. */
const BOM = "\ufeff";
/** A name from the file that a spreadsheet app would take for a formula is written as plain words. */
const plain = (s: string): string => (/^[=@\t]|^[+-](?![\d.,\p{Sc} ])/u.test(s) ? `'${s}` : s);
const cell = (s: string): string => (/[",;\r\n\t]|^\s|\s$/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** Without the line of the total: opened as a table it would be counted once more. */
export const answerCsv = (sheet: Sheet, a: Answer): string => csvOf(answerTable(sheet, a, false));
export const csvOf = (lines: readonly (readonly string[])[]): string => [BOM, ...lines.map((line) => `${line.map((s) => cell(plain(s))).join(",")}\r\n`)].join("");

/** "Workshop budget.csv" → "Workshop budget, Actual added up for each Category.csv". */
export function answerName(file: string, sheetName: string, sheet: Sheet, a: Answer): string {
  const words = (s: string, most: number, size: number): string => inBytes([...s.replace(/[\p{Cc}<>:"|?*\\/]+/gu, " ").replace(/\s+/g, " ").trim()].slice(0, most).join("").trim(), size);
  const from = words(file.replace(/\.[a-z]+$/i, ""), 50, 78).replace(/^\.+/, "") || "Table", of = sheetName ? ` ${words(sheetName, 24, 34)}` : "";
  return copyName(`${from}${of}, ${words(answerTitle(sheet, a), 60, 78)}`, ".csv");
}
/** The same name again when it is taken: "… 2.csv". */
export const another = (name: string, n: number): string => (n < 2 ? name : name.replace(/(\.[a-z]+)?$/, ` ${n}$1`));
