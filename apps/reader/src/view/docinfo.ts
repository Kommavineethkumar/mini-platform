// What the Properties sheet says about a document, as plain functions: the paper a page size is, a PDF date, a byte count,
// and the info dictionary read as untrusted text. No DOM, no session: the session reads, the sheet shows.

export interface PaperSize { name: string | null; orientation: "portrait" | "landscape" | "square"; mm: { w: number; h: number } }

/** Named paper sizes in points, short side first. */
const PAPERS: readonly (readonly [string, number, number])[] = [
  ["A3", 841.89, 1190.55],
  ["A4", 595.28, 841.89],
  ["A5", 419.53, 595.28],
  ["Letter", 612, 792],
  ["Legal", 612, 1008],
  ["Tabloid", 792, 1224],
];
/** How far each side may be from a named size, in points (plus a hair for floating-point sums like 595.28 + 2). */
const PAPER_TOLERANCE = 2 + 1e-9;
const MM_PER_PT = 25.4 / 72;

/** Null when either side is not a finite number above 0. */
export function paperName(wPt: number, hPt: number): PaperSize | null {
  if (!(Number.isFinite(wPt) && wPt > 0 && Number.isFinite(hPt) && hPt > 0)) return null;
  const short = Math.min(wPt, hPt), long = Math.max(wPt, hPt);
  const paper = PAPERS.find(([, s, l]) => Math.abs(short - s) <= PAPER_TOLERANCE && Math.abs(long - l) <= PAPER_TOLERANCE);
  const orientation = long - short <= PAPER_TOLERANCE ? "square" : wPt > hPt ? "landscape" : "portrait";
  return { name: paper?.[0] ?? null, orientation, mm: { w: Math.round(wPt * MM_PER_PT), h: Math.round(hPt * MM_PER_PT) } };
}

// D:YYYY then MM DD HH mm SS, each optional only after the one before it; then Z, or +/-HH with an optional 'mm', quotes
// optional. Z may carry an offset of the same shape (many producers write Z00'00'); it is range-checked and ignored, since Z
// already says UTC (ruling 17a-h). Every repeat is bounded and none overlaps, so matching stays linear on hostile input.
const PDF_DATE = /^(?:D:)?(\d{4})(?:(\d{2})(?:(\d{2})(?:(\d{2})(?:(\d{2})(?:(\d{2}))?)?)?)?)?(?:Z(?:(\d{2})'?(?:(\d{2})'?)?)?|([+-])(\d{2})'?(?:(\d{2})'?)?)?$/;
const isLeap = (y: number) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const daysIn = (y: number, m: number) => (m === 2 ? (isLeap(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);

/** "D:YYYYMMDDHHmmSS+HH'mm'" and every shorter form; null for anything else. */
export function parsePdfDate(s: unknown): Date | null {
  if (typeof s !== "string") return null;
  const m = PDF_DATE.exec(s);
  if (!m) return null;
  const num = (i: number, fallback: number) => (m[i] === undefined ? fallback : Number(m[i]));
  const year = num(1, 0), month = num(2, 1), day = num(3, 1), hour = num(4, 0), minute = num(5, 0), second = num(6, 0);
  const zH = num(7, 0), zM = num(8, 0), offH = num(10, 0), offM = num(11, 0);
  if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month) || hour > 23 || minute > 59 || second > 59) return null;
  if (zH > 23 || zM > 59 || offH > 23 || offM > 59) return null;
  const sign = m[9] === "-" ? -1 : 1;
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day); // not Date.UTC: it reads years 0-99 as 1900-1999
  d.setUTCHours(hour, minute, second, 0);
  return new Date(d.getTime() - sign * (offH * 60 + offM) * 60_000);
}

const UNITS = ["KB", "MB", "GB"] as const;
/** "N bytes" below 1024, then KB, MB and GB in steps of 1024 with one decimal and no trailing ".0"; "" for a count that is not finite or below 0. */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return n === 1 ? "1 byte" : `${n} bytes`;
  let v = n / 1024, u = 0;
  // Step on what is shown, so 1023.96 KB reads "1 MB", not "1024 KB".
  while (Math.round(v * 10) / 10 >= 1024 && u < UNITS.length - 1) { v /= 1024; u++; }
  return `${(Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, "")} ${UNITS[u]}`;
}

export interface DocProperties { title: string; author: string; subject: string; keywords: string; creator: string; producer: string; created: Date | null; modified: Date | null; pdfVersion: string; createdCalendar?: string; modifiedCalendar?: string }

/** Longest value shown, in UTF-16 code units, the closing ellipsis included. */
const MAX_TEXT = 500;
/**
 * Characters removed outright (ruling 17a-i): the bidi embedding, override and isolate controls, which reorder the text
 * shown after them, and the invisible U+200B and U+FEFF. The joiners (U+200C, U+200D) and the plain direction marks
 * (U+200E, U+200F, U+061C) stay: ordinary titles in several scripts need them.
 */
const HIDDEN = /[\u202a-\u202e\u2066-\u2069\u200b\ufeff]/g;
/** A value as text: hidden characters removed, control characters made spaces, runs of white space one space, trimmed and cut to `MAX_TEXT`. */
function cleanText(v: unknown): string {
  if (typeof v !== "string") return "";
  const t = v.replace(HIDDEN, "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
  if (t.length <= MAX_TEXT) return t;
  let cut = MAX_TEXT - 1;
  const last = t.charCodeAt(cut - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut--; // a high surrogate whose pair would be cut off
  return t.slice(0, cut) + "…";
}

/** The exact calendar value when a valid PDF date gave no clock time. */
function calendarDate(raw: unknown, date: Date | null): string | undefined {
  const m = date && typeof raw === "string" ? PDF_DATE.exec(raw) : null;
  return m && m[4] === undefined ? [m[1], m[2], m[3]].filter(Boolean).join("-") : undefined;
}

/** The properties in a PDF's info dictionary. Every field is untrusted text. */
export function docProperties(info: unknown): DocProperties {
  const get = (key: string): unknown => {
    if (typeof info !== "object" || info === null) return undefined;
    try { return (info as Record<string, unknown>)[key]; } catch { return undefined; }
  };
  const creationDate = get("CreationDate"), modificationDate = get("ModDate");
  const created = parsePdfDate(creationDate), modified = parsePdfDate(modificationDate);
  const createdCalendar = calendarDate(creationDate, created), modifiedCalendar = calendarDate(modificationDate, modified);
  return {
    title: cleanText(get("Title")),
    author: cleanText(get("Author")),
    subject: cleanText(get("Subject")),
    keywords: cleanText(get("Keywords")),
    creator: cleanText(get("Creator")),
    producer: cleanText(get("Producer")),
    created, modified,
    ...(createdCalendar ? { createdCalendar } : {}),
    ...(modifiedCalendar ? { modifiedCalendar } : {}),
    pdfVersion: cleanText(get("PDFFormatVersion")),
  };
}
