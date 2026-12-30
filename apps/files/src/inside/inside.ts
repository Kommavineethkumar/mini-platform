// Names from what is inside (Labs): what the start of a file says it is. A title somebody wrote is taken; anything less sure
// (a sentence, a log line, a table's column names, "Untitled") is not, because no name beats a poor one. Pure.
import { splitEnding } from "../pick/names";
import { parseDelimited, separatorOf } from "../core";
import { calm, cutLines, DAY_LABEL, DETAIL, NUMBER_LABEL, PAPER, PAPER_ONLY, plainTitle, titleLine, usable } from "@mini/filetext/titles";
import { dayInName, findDay, type Day, type Time } from "./dates";
import { pdfTitle } from "./pdf";
import { photoTaken, type Taken } from "./photo";
import { withoutCopyMarks } from "./weak";

export { calm, plainTitle, usable };

export interface Found {
  /** Words for the name, as the file has them. */
  title?: string;
  /** Where they came from, shown beside the name: "Heading in the file". */
  from: string;
  day?: Day;
  time?: Time;
  /** Said when the day is used: "the invoice date". */
  dayFrom?: string;
  /** The day belongs in the name whatever the folder does ("must"), or unless the folder writes none ("may"). Left out: only where the folder's names have days. */
  dayWanted?: "must" | "may";
  /** An invoice's number and the like, used only to tell two alike names apart. */
  number?: string;
  /** The small picture a camera keeps in the photo, so a person can tell which one it is. */
  thumb?: Taken["thumb"];
}

export type How = "markdown" | "text" | "email" | "page" | "table" | "json" | "drawing" | "pdf" | "photo";
const HOW: Record<string, How> = {
  md: "markdown", markdown: "markdown", mdx: "markdown", txt: "text", text: "text", eml: "email", html: "page", htm: "page", csv: "table", tsv: "table",
  json: "json", svg: "drawing", pdf: "pdf", jpg: "photo", jpeg: "photo",
};
const KB = 1024;
/** How much is read of each kind: the start, and of a PDF its end too. A photo's own notes are in its first 64 KB. */
export const READS: Record<How, { start: number; end?: number }> = {
  markdown: { start: 32 * KB }, text: { start: 16 * KB }, email: { start: 32 * KB }, page: { start: 64 * KB }, table: { start: 8 * KB },
  json: { start: 256 * KB }, drawing: { start: 16 * KB }, pdf: { start: 64 * KB, end: 64 * KB }, photo: { start: 68 * KB },
};
export const howOf = (name: string): How | undefined => HOW[splitEnding(name, "file")[1].slice(1).toLowerCase()];

// ---- lines of plain text ----

/** The day a letter or an invoice gives itself, and its number. */
function paperwork(lines: readonly string[]): Pick<Found, "day" | "dayFrom" | "number"> {
  const out: Pick<Found, "day" | "dayFrom" | "number"> = {};
  for (const [i, raw] of lines.slice(0, 80).entries()) {
    const line = raw.replace(/[*_`|]/g, " ").trim();
    if (!out.number) { const number = NUMBER_LABEL.exec(line)?.[1]; if (number && /\d/.test(number)) out.number = number; }
    if (out.day) continue;
    const label = DAY_LABEL.exec(line), named = label && findDay(label[2] ?? "");
    if (named && named.at < 12) {
      const said = (label[1] ?? "").toLowerCase();
      out.day = named.day; out.dayFrom = / date$/.test(said) ? `the ${said}` : "the date in it";
      continue;
    }
    // A letter: its day stands on a line of its own near the top.
    const alone = i < 20 ? findDay(line) : undefined;
    if (alone && line.length - alone.length <= 14 && line.length <= 40) { out.day = alone.day; out.dayFrom = "the date in it"; }
  }
  return out;
}

/** Text with no heading of its own: the first line when it is a title, the subject of a letter, or who an invoice is from. */
function fromText(text: string): Found | undefined {
  const lines = cutLines(text, 400), said = lines.map((line, i) => ({ line: line.trim(), next: lines[i + 1] })).filter(({ line }) => line && !/^[\W_]+$/.test(line)).slice(0, 60);
  const paper = paperwork(lines);
  const about = said.slice(0, 30).map(({ line }) => /^(?:re|subject|regarding)\s?:\s*(.{3,120})$/i.exec(line)?.[1]).find(Boolean);
  const subject = usable(about);
  if (subject) return { title: subject, from: "Subject line", ...paper };

  // The first few lines, past an address, a day or a phone number. Prose there means the file has no title.
  let title: string | undefined, kind: string | undefined;
  for (const { line, next } of said.slice(0, 8)) {
    const only = PAPER_ONLY.exec(plainTitle(line));
    if (only) { kind ??= only[1]?.toLowerCase(); if (title) break; continue; }
    if (DETAIL.test(line) || DAY_LABEL.test(line) || NUMBER_LABEL.test(line)) continue;
    const day = findDay(line);
    if (day && line.length - day.length <= 14) continue;
    if (title) { if (kind) break; continue; }
    title = titleLine(kind ? line.replace(/^(?:from|seller|supplier|issued by)\s?:\s*/i, "") : line, next);
    if (!title) break;
  }
  if (kind) {
    // "From: Acme Supplies" says it better than whichever line came first.
    const party = (usable(said.map(({ line }) => /^(?:from|seller|supplier|issued by)\s?:\s*(.{3,80})$/i.exec(line)?.[1]).find(Boolean)) ?? title)?.replace(/,?\s+(?:ltd|limited|inc|llc|llp|plc|gmbh|s\.?a\.?r\.?l|pty ltd)\.?$/i, "");
    if (party) return { title: PAPER.test(party) || party.toLowerCase().includes(kind) ? party : `${party} ${kind}`, from: "Who it is from", ...paper };
    if (paper.number) return { title: `${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${paper.number}`, from: "Its number", ...paper };
    return undefined;
  }
  const dear = said.slice(0, 25).map(({ line }) => /^dear\s+((?:(?:mr|mrs|ms|miss|mx|dr|prof)\.?\s+)?\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,2})\s*,?$/iu.exec(line)?.[1]).find(Boolean);
  if (dear && !/^(sir|madam|customer|all|team)\b/i.test(dear)) return { title: `Letter to ${dear.replace(/\./g, "")}`, from: "Who the letter is to", ...paper };
  return title ? { title, from: "First line", ...paper } : undefined;
}

// ---- the kinds ----

const inline = (text: string) => text.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`([^`]*)`/g, "$1").replace(/<[^>]{0,200}>/g, " ").replace(/\{#[^}]*\}\s*$/, "").replace(/[*_]{1,3}(\S(?:.*?\S)?)[*_]{1,3}/g, "$1").replace(/\s#+\s*$/, "");

function fromMarkdown(text: string): Found | undefined {
  let lines = cutLines(text, 1200), front: readonly string[] = [];
  if (/^---\s*$/.test(lines[0] ?? "")) {
    const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (end > 0) { front = lines.slice(1, end); lines = lines.slice(end + 1); }
  }
  const field = (key: string) => front.map((line) => new RegExp(`^${key}\\s*:\\s*(.+)$`, "i").exec(line)?.[1]).find(Boolean)?.replace(/\s+#.*$/, "").replace(/^(["'])(.*)\1$/, "$2");
  const when = findDay(field("date") ?? ""), day = when ? { day: when.day, dayFrom: "its date" } : paperwork(lines);
  const own = usable(field("title"));
  if (own) return { title: own, from: "Title in the file", ...day };
  let fence = "";
  for (const [i, line] of lines.entries()) {
    const mark = /^\s{0,3}(```+|~~~+)/.exec(line)?.[1]?.slice(0, 3);
    if (mark) { fence = fence ? (fence === mark ? "" : fence) : mark; continue; }
    if (fence) continue;
    const under = lines[i + 1] ?? "", raw = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line)?.[1] ?? (/^\s{0,3}(=+|-{3,})\s*$/.test(under) && line.trim() && !/^\s*[-*+>|]/.test(line) ? line : undefined);
    if (raw === undefined) continue;
    // The first heading is the file's own name for itself. If that says nothing, a later one is only a part of it.
    const title = usable(inline(raw));
    if (title && !PAPER_ONLY.test(title)) return { title, from: "Heading in the file", ...day };
    if (title) return fromText([inline(raw), ...lines.slice(i + 1).map(inline)].join("\n"));
    return undefined;
  }
  return fromText(lines.map(inline).join("\n"));
}

const decodeWord = (charset: string, how: string, data: string): string => {
  try {
    const raw = how.toLowerCase() === "b" ? atob(data.replace(/\s/g, "")) : data.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    return new TextDecoder(charset.split("*")[0]).decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
  } catch { return ""; }
};
/** "=?utf-8?Q?Caf=C3=A9?=" as "Café"; two such words in a row are one. */
export const mailWords = (text: string) => text.replace(/(\?=)\s+(=\?)/g, "$1$2").replace(/=\?([\w*.-]{1,40})\?([bq])\?([^?]{0,400})\?=/gi, (_, charset: string, how: string, data: string) => decodeWord(charset, how, data));

function fromEmail(text: string): Found | undefined {
  const head = (text.split(/\r?\n\r?\n/, 1)[0] ?? "").replace(/\r?\n[ \t]+/g, " "), field = (key: string) => new RegExp(`^${key}:[ \\t]*(.{1,1000})$`, "im").exec(head)?.[1];
  const title = usable(mailWords(field("subject") ?? "").replace(/^(?:\s*(?:re|fwd?|aw|wg|sv|tr|rv)\s?(?:\[\d+\])?:)+/i, "")), sent = findDay(field("date") ?? "");
  return title ? { title, from: "Subject of the email", ...(sent ? { day: sent.day, dayFrom: "the day it was sent", dayWanted: "may" as const } : {}) } : undefined;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", eacute: "é", uuml: "ü", ouml: "ö", auml: "ä" };
/** Markup as the words it shows. */
export const plainMarkup = (markup: string) => markup.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]*>/g, " ").replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|\w{2,8});/gi, (all, name: string) => {
  const code = name[0] === "#" ? Number(/^#x/i.test(name) ? `0x${name.slice(2)}` : name.slice(1)) : 0;
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ENTITIES[name.toLowerCase()] ?? all;
});
const element = (text: string, name: string) => new RegExp(`<${name}(?:\\s[^>]{0,300})?>([\\s\\S]{1,600}?)</${name}\\s*>`, "i").exec(text)?.[1];

function fromPage(text: string): Found | undefined {
  const body = text.replace(/<!--[\s\S]*?-->/g, "");
  // An svg in the page has a title of its own; the page's comes first or in its head.
  const title = usable(plainMarkup(element(body.split(/<body[\s>]/i, 1)[0] ?? "", "title") ?? ""));
  if (title) return { title, from: "Title of the page" };
  const heading = usable(plainMarkup(element(body, "h1") ?? ""));
  return heading ? { title: heading, from: "Heading in the page" } : undefined;
}

function fromTable(text: string, name: string): Found | undefined {
  // Column names are no title. A line above them that fills one cell only is.
  const rows = parseDelimited(text, separatorOf(name, text), 6).map((row) => row.map((cell) => cell.trim())), filled = (row: readonly string[] | undefined) => row?.filter(Boolean).length ?? 0;
  if (filled(rows[0]) !== 1 || !rows[0]?.[0] || !rows.slice(1).some((row) => filled(row) > 1)) return undefined;
  const title = rows[0][0].split(/\s+/).length <= 12 ? usable(rows[0][0]) : undefined;
  return title ? { title, from: "Title above the table" } : undefined;
}

function fromJson(text: string): Found | undefined {
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return undefined; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  for (const key of ["title", "name"]) {
    const own = Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
    const title = typeof own === "string" && own.length <= 160 && !/^@|[\\/]/.test(own) ? usable(own) : undefined;
    if (title) return { title, from: key === "title" ? "Title in the file" : "Name in the file" };
  }
  return undefined;
}

/** Text in whichever of the usual ways it was saved, or nothing when it is not text. The last letter may be cut in two. */
export function readWords(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 4096).includes(0)) return undefined;
  const text = new TextDecoder().decode(bytes);
  return text.slice(0, -3).includes("\uFFFD") ? new TextDecoder("windows-1252").decode(bytes) : text;
}

/** What the file says it is. `start` is its first bytes, `end` its last ones (PDF), `whole` that nothing was left out. */
export function whatIsInside(name: string, start: Uint8Array, whole: boolean, end?: Uint8Array): Found | undefined {
  const how = howOf(name);
  if (how === "photo") {
    const taken = photoTaken(start);
    return taken && (taken.day || taken.thumb) ? { from: "Date the photo was taken", ...(taken.day ? { day: taken.day, dayWanted: "must" as const, ...(taken.time ? { time: taken.time } : {}) } : {}), ...(taken.thumb ? { thumb: taken.thumb } : {}) } : undefined;
  }
  if (how === "pdf") {
    const title = usable(pdfTitle(end ? [start, end] : [start]));
    return title ? { title, from: "Title of the PDF" } : undefined;
  }
  const text = how && readWords(start);
  if (!text?.trim()) return undefined;
  if (how === "json") return whole ? fromJson(text) : undefined;
  if (how === "drawing") { const title = usable(plainMarkup(element(text.replace(/<!--[\s\S]*?-->/g, ""), "title") ?? "")); return title ? { title, from: "Title of the drawing" } : undefined; }
  return how === "markdown" ? fromMarkdown(text) : how === "email" ? fromEmail(text) : how === "page" ? fromPage(text) : how === "table" ? fromTable(text, name) : fromText(text);
}

/** What the old name itself is worth: the day in it is kept, and is a better name on its own than "PXL_20260314_103211". */
export function withOldName(name: string, found: Found | undefined): Found | undefined {
  const old = dayInName(withoutCopyMarks(splitEnding(name, "file")[0]));
  if (!old) return found?.title || found?.day ? found : undefined;
  if (found?.day && !found.title) return found;
  if (found?.title) return found.day ? found : { ...found, day: old.day, dayFrom: "the date it had", dayWanted: "must" };
  return old.time ? { ...found, from: "Date in the old name", day: old.day, dayWanted: "must", time: old.time } : undefined;
}
