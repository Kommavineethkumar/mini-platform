// Kindle's "My Clippings.txt": every highlight, note and bookmark ever made, one after the other, in the language of the device.
//
//   Dune (Herbert, Frank)
//   - Your Highlight on page 12 | location 170-172 | Added on Sunday, March 3, 2019 8:24:11 PM
//
//   Fear is the mind-killer.
//   ==========
//
// Nothing is ever changed in it: a highlight made longer or shorter is a second entry, and a note is an entry of its own at the
// place where the highlight ends. So the last version stands for the ones before it, and a note goes to its highlight. Words of a
// language that is not known here still give a highlight, only without a page or a date. Pure.
import { clippingsIn, isClippings } from "@mini/bring/readings";
import { authorName, type Left, type Read, type Row } from "./model";

export { clippingsIn, isClippings };

const BOOKMARK = /bookmark|lesezeichen|marcador|marque-page|signet|segnalibro|bladwijzer|zakładk|bokmärke|закладк|ブックマーク|书签|書籤|북마크/iu;
const NOTE = /\bnotes?\b|notiz|\bnotas?\b|notitie|notatk|anteckning|заметк|メモ|笔记|筆記|備註|메모/iu;
const PAGE = /(?:\bpages?|\bseiten?|\bp[áa]ginas?|\bpagina[’']?s?|\bstron\p{L}*|\bsidan?|страниц\p{L}*)\s*(\d+(?:\s*[-–]\s*\d+)?|[ivxlcdm]+\b)|(\d+(?:\s*[-–]\s*\d+)?)\s*(?:ページ|页|頁|페이지)/iu;
const PLACE = /(?:\bloc(?:ation|atie|\.)?s?|\bpositions?|\bposici[óo]n(?:es)?|\bemplacements?|\bposizion[ei]|\bposi[çc](?:[ãa]o|[õo]es)|\bpos\.|\bpozycj\p{L}*|\bplats|мест\p{L}*|位置|위치)\s*(?:no\.?|nr\.?)?\s*[:#]?\s*(\d+)(?:\s*[-–]\s*(\d+))?/iu;

const MONTHS: readonly string[] = [
  "january januar enero janvier gennaio janeiro januari января jan", "february februar febrero fevrier febbraio fevereiro februari февраля feb",
  "march marz marzo mars marco maart марта mar", "april abril avril aprile апреля apr", "may mai mayo maggio maio mei maj мая",
  "june juni junio juin giugno junho июня jun", "july juli julio juillet luglio julho июля jul", "august agosto aout augustus augusti августа aug",
  "september septiembre septembre settembre setembro сентября sep sept", "october oktober octubre octobre ottobre outubro октября oct",
  "november noviembre novembre novembro ноября nov", "december dezember diciembre decembre dicembre dezembro декабря dec",
];
const MONTH = new Map(MONTHS.flatMap((names, i) => names.split(" ").map((n) => [n, i] as const)));

/** The day and time at the end of an entry's second line, as this computer's clock had it, or nothing when it is written some other way. */
export function kindleTime(raw: string): number | undefined {
  const time = /(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(?:([ap])\.?\s?m\b)?/i.exec(raw), day = time ? raw.slice(0, time.index) + raw.slice(time.index + time[0].length) : raw;
  let y = 0, m = -1, d = 0;
  const cjk = /(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(\d{1,2})/.exec(day);
  if (cjk) { y = Number(cjk[1]); m = Number(cjk[2]) - 1; d = Number(cjk[3]); }
  else {
    y = Number(/\b((?:19|20)\d\d)\b/.exec(day)?.[1] ?? 0);
    m = (day.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/\p{L}+/gu) ?? []).map((w) => MONTH.get(w) ?? -1).find((n) => n >= 0) ?? -1;
    d = Number(/(?<!\d)(\d{1,2})(?!\d)/.exec(day)?.[1] ?? 0);
  }
  if (!y || m < 0 || !d || d > 31) return undefined;
  let h = Number(time?.[1] ?? 0);
  const late = /p/i.test(time?.[4] ?? "") || /下午|午後|晚上|오후/.test(day), early = /a/i.test(time?.[4] ?? "") || /上午|午前|凌晨|오전/.test(day);
  if (late && h < 12) h += 12; else if (early && h === 12) h = 0;
  const at = new Date(y, m, d, h, Number(time?.[2] ?? 0), Number(time?.[3] ?? 0)).getTime();
  return Number.isFinite(at) ? at : undefined;
}

interface Entry { row: Row; kind: "highlight" | "note"; line: number }

/** "Title (Author)": the last brackets on the line. */
function titleAndAuthor(line: string): { title: string; author?: string } {
  const s = line.replace(/[\ufeff\u200b]/g, "").trim();
  if (!/[)）]$/.test(s)) return { title: s };
  let deep = 0;
  for (let i = s.length - 1; i > 0; i--) {
    if (/[)）]/.test(s[i] ?? "")) deep++;
    else if (/[(（]/.test(s[i] ?? "") && --deep === 0) {
      const title = s.slice(0, i).trim(), author = authorName(s.slice(i + 1, -1));
      return title && author ? { title, author } : { title: s };
    }
  }
  return { title: s };
}

/** "1234-35" is 1234 to 1235. */
const lastOf = (from: number, to: string | undefined): number => {
  if (!to) return from;
  const head = String(from), full = to.length < head.length ? Number(head.slice(0, head.length - to.length) + to) : Number(to);
  return full >= from ? full : from;
};

function where(meta: string): Pick<Row, "page" | "from" | "to"> {
  const page = PAGE.exec(meta), place = PLACE.exec(meta), p = (page?.[1] ?? page?.[2])?.replace(/\s*[-–]\s*/, "-");
  const from = place ? Number(place[1]) : undefined;
  return { ...(p ? { page: p } : {}), ...(from === undefined ? {} : { from, to: lastOf(from, place?.[2]) }) };
}

export function readKindle(text: string): Read {
  const lines = text.split(/\r\n?|\n/), entries: Entry[] = [], left: Left[] = [];
  let start = 0;
  const take = (end: number, closed: boolean): void => {
    let at = start;
    start = end + 1;
    while (at < end && !(lines[at] ?? "").replace(/\ufeff/g, "").trim()) at++;
    if (at >= end) return;
    const head = titleAndAuthor(lines[at] ?? ""), meta = (lines[at + 1] ?? "").replace(/^[\ufeff\s]+/, ""), said = { line: at + 1, text: head.title };
    if (!head.title || !/^[-–—•]\s*\S/.test(meta)) { left.push({ ...said, text: head.title || "(empty)", reason: "broken" }); return; }
    const parts = meta.replace(/^[-–—•]\s*/, "").split("|"), last = parts.at(-1) ?? "", dated = parts.length > 1 && !PLACE.test(last) && !PAGE.test(last);
    const place = dated ? parts.slice(0, -1).join("|") : parts.join("|"), when = kindleTime(dated ? last : "");
    const words = lines.slice(at + 2, end).join("\n").replace(/[\ufeff\u200b]/g, "").trim();
    if (BOOKMARK.test(place)) { left.push({ ...said, reason: "bookmark" }); return; }
    const kind = NOTE.test(place) ? "note" : "highlight";
    // What Kindle writes in place of words past the publisher's limit.
    if (kind === "highlight" && /^<[^<>]{12,}>$/.test(words)) { left.push({ ...said, reason: "limit" }); return; }
    if (!words) { left.push({ ...said, reason: closed ? "empty" : "broken" }); return; }
    entries.push({ kind, line: at + 1, row: { ...head, text: words, ...where(place), ...(when === undefined ? {} : { at: when }) } });
  };
  for (let i = 0; i < lines.length; i++) if (/^={10}\s*$/.test(lines[i] ?? "")) take(i, true);
  take(lines.length, false);
  return { tool: "kindle", left, ...joined(entries) };
}

const NEAR = 32;
/** Steps of the book a mark is looked up by: a place count goes in the hundreds, pages by one. */
const steps = (r: Row): string[] => {
  if (r.from !== undefined) { const out: string[] = []; for (let n = Math.floor(r.from / NEAR); n <= Math.floor((r.to ?? r.from) / NEAR) && out.length < 200; n++) out.push(`l${n}`); return out; }
  return [`p${r.page ?? ""}`];
};
const over = (a: Row, b: Row): boolean => (a.from !== undefined && b.from !== undefined ? a.from <= (b.to ?? b.from) && b.from <= (a.to ?? a.from) : a.page === b.page);
const flat = (s: string): string => s.replace(/\s+/g, " ").trim();

/** The last version of each highlight, with the note that was put on it. */
function joined(entries: readonly Entry[]): { rows: Row[]; again: number } {
  const books = new Map<string, { marks: Map<string, Set<Row>>; notes: Map<string, Row> }>(), rows = new Set<Row>();
  let again = 0;
  const bookOf = (r: Row) => { const k = `${r.title}\n${r.author ?? ""}`; let b = books.get(k); if (!b) { b = { marks: new Map(), notes: new Map() }; books.set(k, b); } return b; };
  const near = (r: Row): Row[] => { const b = bookOf(r).marks; return [...new Set(steps(r).flatMap((s) => [...(b.get(s) ?? [])]))].filter((x) => over(x, r)); };
  for (const { row, kind } of entries) {
    const book = bookOf(row);
    if (kind === "note") {
      // A note that was written again stands at the same place, and the last one counts when it goes on from the first.
      const at = `${row.page ?? ""}|${row.from ?? ""}`, was = book.notes.get(at);
      if (was && (flat(row.text).startsWith(flat(was.text)) || flat(was.text).startsWith(flat(row.text)))) { was.text = row.text; again++; } else book.notes.set(was ? `${at}|${row.text}` : at, { ...row });
      continue;
    }
    const mine = flat(row.text);
    for (const old of near(row)) {
      const its = flat(old.text);
      if (!its.includes(mine) && !mine.includes(its)) continue;
      again++;
      rows.delete(old);
      for (const s of steps(old)) book.marks.get(s)?.delete(old);
    }
    rows.add(row);
    for (const s of steps(row)) { const held = book.marks.get(s); if (held) held.add(row); else book.marks.set(s, new Set([row])); }
  }
  for (const book of books.values()) for (const note of book.notes.values()) {
    // Kindle puts a note where its highlight ends. Several can end there: the one whose end it is, then the shortest.
    const free = near(note).sort((a, b) => Math.abs((a.to ?? 0) - (note.from ?? 0)) - Math.abs((b.to ?? 0) - (note.from ?? 0)) || a.text.length - b.text.length);
    const [on] = note.from === undefined && !note.page ? [] : free;
    if (on) on.note = on.note ? `${on.note}\n\n${note.text}` : note.text;
    else rows.add({ ...note, text: "", note: note.text });
  }
  return { rows: [...rows], again };
}
