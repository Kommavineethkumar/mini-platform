// Highlights from books, as notes: one note for each book. A Kindle writes "My Clippings.txt", one entry after another over all books in the
// order they were made; Readwise exports a table with a row for each highlight. Both are written from memory of the files themselves: the
// lines of a Kindle's entry are in its own language, so only the marks round them are gone by. Pure.
import { columnKey, readTable, unguard } from "@mini/bring/csv";
import { MAX_TEXT } from "../core";

export interface BookNote { title: string; text: string; at?: number }
interface Light { words: string; where: string; own?: string }
interface Book { title: string; author: string; lights: Light[]; at?: number }

const line = (s: string): string => s.replace(/[\ufeff\u200b]/g, "").replace(/\s+/g, " ").trim();
/** As words in a note: a line that would start a heading, a list or a quote of its own says what it says. */
const quoted = (s: string): string => s.trim().split(/\r\n?|\n/).map((l) => `> ${l.trim()}`.trimEnd()).join("\n");
const heading = (s: string): string => line(s).slice(0, 300);
/** Books in one import, and highlights of one book. */
const BOOKS = 5_000;

const RULE = /^={10}\s*$/m;
export const isClippings = (text: string): boolean => { const head = text.slice(0, 20_000); return RULE.test(head) && /^\ufeff?[^\n]+\r?\n\s*-\s[^\n]*\|[^\n]*\r?\n/.test(head); };

/** A Kindle's clippings. `marks`: entries that are only a place in a book, with no words. */
export function readClippings(text: string): { books: BookNote[]; marks: number } {
  const books = new Map<string, Book>();
  let marks = 0;
  for (const entry of text.split(/^={10}\s*$/m)) {
    const rows = entry.replace(/^\s+/, "").split(/\r\n?|\n/), named = line(rows[0] ?? ""), about = line(rows[1] ?? "");
    if (!named || !about.startsWith("-")) continue;
    const words = rows.slice(2).join("\n").trim();
    if (!words) { marks++; continue; }
    // "The Title (Last, First)": the last brackets hold who wrote it.
    const who = /^(.*\S)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)$/.exec(named), title = who?.[1] ?? named;
    // "- Your Highlight on page 12 | Location 170-172 | Added on …": where it is stands before the last part, which is when.
    const parts = about.slice(1).split("|").map(line), place = parts.slice(0, Math.max(1, parts.length - 1)).join(", ");
    const number = /(\d[\d-]*)\D*$/.exec(place)?.[1] ?? "", note = /\b(note|notiz|nota|notitie|anteckning)\b/i.test(place) || /笔记|メモ/.test(place);
    const book = books.get(named) ?? { title, author: who?.[2] ?? "", lights: [] };
    books.set(named, book);
    const last = book.lights[book.lights.length - 1], where = place.replace(/^.*?(?=\b(page|location|loc|seite|position|página|posición|pagina|posizione|emplacement)\b)/i, "");
    // A note is written right after the highlight it is on.
    if (note && last && !last.own && ends(last.where) === ends(number)) { last.own = words; continue; }
    if (note) { book.lights.push({ words: "", where, own: words }); continue; }
    // A highlight made longer or shorter is written again: the newer one takes its place.
    const again = book.lights.findIndex((l) => l.words && (l.words.includes(words) || words.includes(l.words)) && first(l.where) === first(where));
    if (again >= 0) { const was = book.lights[again]; book.lights[again] = { words, where, ...(was?.own ? { own: was.own } : {}) }; }
    else book.lights.push({ words, where });
  }
  return { books: [...books.values()].slice(0, BOOKS).flatMap(notesOf), marks };
}
const first = (where: string): string => /\d+/.exec(where)?.[0] ?? where;
const ends = (where: string): string => /(\d+)\D*$/.exec(where)?.[1] ?? where;

/** A Readwise export, told by its columns, or null for another table. */
export function readReadwise(text: string): BookNote[] | null {
  const head = text.slice(0, 2_000);
  if (!/highlight/i.test(head) || !/book title/i.test(head)) return null;
  const t = readTable(text), at = { words: t.find("Highlight"), title: t.find("Book Title"), author: t.find("Book Author"), own: t.find("Note"), kind: t.find("Location Type"), where: t.find("Location"), when: t.find("Highlighted at") };
  if (at.words < 0 || at.title < 0 || columnKey(t.columns[at.words] ?? "") !== "highlight") return null;
  const books = new Map<string, Book>();
  for (const { cells } of t.rows) {
    const cell = (i: number): string => (i < 0 ? "" : unguard(cells[i] ?? ""));
    const words = cell(at.words).trim(), own = cell(at.own).trim(), title = line(cell(at.title)) || "Untitled", author = line(cell(at.author)), key = `${title}\n${author}`;
    if (!words && !own) continue;
    const kind = line(cell(at.kind)).toLowerCase(), place = line(cell(at.where)), time = Date.parse(cell(at.when));
    const book = books.get(key) ?? { title, author, lights: [] };
    books.set(key, book);
    if (Number.isFinite(time)) book.at = Math.max(book.at ?? 0, time);
    // "order" and "time_offset" say nothing to a person.
    book.lights.push({ words, where: place && place !== "0" && /^(page|location)$/.test(kind) ? `${kind} ${place}` : "", ...(own ? { own } : {}) });
  }
  return [...books.values()].slice(0, BOOKS).flatMap(notesOf);
}

/** A book as a note, or as several when one cannot hold it all. */
function notesOf(b: Book): BookNote[] {
  const out: BookNote[] = [], title = heading(b.title), room = MAX_TEXT - 2_000;
  let text = "";
  const close = (): void => {
    if (!text) return;
    const name = out.length ? `${title} (part ${out.length + 1})` : title;
    out.push({ title: name, text: [`# ${name}`, ...(b.author ? [heading(b.author)] : []), text.trim()].join("\n\n"), ...(b.at ? { at: b.at } : {}) });
    text = "";
  };
  for (const l of b.lights) {
    const where = line(l.where).toLowerCase(), one = [...(l.words ? [`${quoted(l.words)}${where ? `\n>\n> — ${where}` : ""}`] : []), ...(l.own ? [l.words || !where ? l.own.trim() : `${l.own.trim()} (${where})`] : [])].join("\n\n").slice(0, room);
    if (text.length + one.length > room) close();
    text += `${one}\n\n`;
  }
  close();
  return out;
}
