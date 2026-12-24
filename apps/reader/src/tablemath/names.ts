// Work with a table on the page (Labs): the folder and the file name a table is saved under.
import { copyName } from "../view/save";

export const FOLDER = "Tables from PDFs";
/** A PDF's title can be anything its maker typed; this much of it is enough to know it by. */
const TITLE = 80;

/** "Deal, p 3.csv", or with a number where that name is taken: "Deal, p 3 (2).csv". `taken`: the names in the folder. */
export function fileName(title: string, page: string, taken: Iterable<string>): string {
  const cut = [...title.replace(/\.pdf$/i, "").replace(/\s+/g, " ").trim()].slice(0, TITLE).join("").trim();
  const clean = (s: string) => copyName(s.replace(/[/\\]/g, "-")).replace(/\.pdf$/i, ""), base = clean(`${clean(cut)}, p ${page.slice(0, 12)}`);
  return free(base, 1, taken);
}
/** The next free name after one that turned out to be taken. */
export function nextName(name: string, taken: Iterable<string>): string {
  const m = /^(.*?)(?: \((\d{1,4})\))?\.csv$/i.exec(name);
  return free(m?.[1] ?? name, Number(m?.[2] ?? 1) + 1, taken);
}
function free(base: string, from: number, taken: Iterable<string>): string {
  // Two names that differ in capitals, or in how an accent is stored, are one file on some disks.
  const flat = (n: string) => n.normalize("NFC").toLowerCase(), have = new Set([...taken].map(flat));
  for (let n = from; ; n++) {
    const name = `${base}${n > 1 ? ` (${n})` : ""}.csv`;
    if (!have.has(flat(name))) return name;
  }
}
