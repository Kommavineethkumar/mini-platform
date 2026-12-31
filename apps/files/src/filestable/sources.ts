// Make a table from these files (Labs): which files can be read, and their bytes or a PDF's items as a paper the rules read. Pure.
import { splitEnding } from "../pick/names";
import { mailWords, plainMarkup, readWords } from "../inside/inside";
import type { Run } from "./paper";

export type Form = "pdf" | "office" | "sheet" | "text" | "picture";
const FORMS: Record<string, Form> = { pdf: "pdf", docx: "office", xlsx: "sheet", csv: "sheet", tsv: "sheet", txt: "text", text: "text", md: "text", markdown: "text", eml: "text", html: "text", htm: "text",
  jpg: "picture", jpeg: "picture", png: "picture", webp: "picture", gif: "picture" };
/** Kinds a person would expect to be read and that are not: said by name. */
const CLOSED = new Set("doc odt rtf pages xls ods numbers ppt pptx msg heic heif tif tiff".split(" "));
const ending = (name: string) => splitEnding(name, "file")[1].slice(1).toLowerCase();
export const formOf = (name: string): Form | undefined => FORMS[ending(name)];
export const isClosed = (name: string): boolean => CLOSED.has(ending(name));

export interface Item { path: string; name: string; kind: string; size: number; mtime?: number | null; hidden?: boolean; blocked?: boolean }
/** Made once: `localeCompare` with options makes one for every two names, a second or more in a full folder. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Files read at one go. */
export const MOST_FILES = 300;
export interface Sorted { read: Item[]; pictures: Item[]; /** Left out, with why in words. */ out: { why: string; names: string[] }[]; more: number }

/**
 * What of a folder, or of what was picked, goes into the table. A spreadsheet in a folder is a table already, often the one made here
 * the last time, so it goes in only when it was picked. Photos stand in the table only beside papers, or when picked.
 */
export function sortOut(items: readonly Item[], picked: boolean): Sorted {
  const files = items.filter((i) => i.kind === "file" && !i.hidden && !i.blocked).sort((a, b) => byName.compare(a.name, b.name));
  const read: Item[] = [], pictures: Item[] = [], sheets: string[] = [], closed: string[] = [], other: string[] = [];
  for (const item of files) {
    const form = formOf(item.name);
    if (form === "picture") pictures.push(item);
    else if (form === "sheet" && !picked) sheets.push(item.name);
    else if (form && item.size > 0) read.push(item);
    else (isClosed(item.name) ? closed : other).push(item.name);
  }
  const shown = picked || (read.length && pictures.length <= read.length) ? pictures : [], out: Sorted["out"] = [];
  const left = (names: string[], one: string, many: string) => { if (names.length) out.push({ why: `${names.length} ${names.length === 1 ? one : many}`, names }); };
  if (pictures.length && !shown.length) left(pictures.map((i) => i.name), "picture is left out", "pictures are left out");
  left(sheets, "spreadsheet is left out", "spreadsheets are left out");
  left(closed, "file is of a kind Files can't read here", "files are of kinds Files can't read here");
  if (picked) left(other, "picked item is no document", "picked items are no documents");
  const all = [...read, ...shown], kept = new Set(all.slice(0, MOST_FILES));
  return { read: read.filter((i) => kept.has(i)), pictures: shown.filter((i) => kept.has(i)), out, more: Math.max(0, all.length - MOST_FILES) };
}

/** pdf.js's own view of a page, as far as it is needed here. */
export interface View { convertToViewportRectangle(rect: [number, number, number, number]): number[] }
/** A page's text items as runs from the top left, the way the page is shown. Words that run up or down the page are left out. */
export function pageOf(w: number, h: number, items: readonly { str?: string; transform?: number[]; width?: number }[], view: View): { w: number; h: number; runs: Run[] } {
  const runs: Run[] = [];
  for (const { str, transform, width = 0 } of items) {
    if (!str?.trim() || !transform || transform.length < 6) continue;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = transform, along = Math.hypot(a, b) || 1, size = Math.hypot(c, d);
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = view.convertToViewportRectangle([e, f, e + (a / along) * width, f + (b / along) * width]);
    if (Math.abs(y1 - y0) > Math.abs(x1 - x0) * 0.2 + 0.5 || !(size > 0)) continue;
    runs.push({ text: str, x: Math.min(x0, x1), base: Math.max(y0, y1), w: Math.max(Math.abs(x1 - x0), size * 0.1), h: size });
  }
  return { w, h, runs };
}

/** The pages of a long PDF that are read: its first ones and its last, where the sums stand. */
export const PAGES = { first: 8, last: 4 };
export const pagesToRead = (count: number): number[] => Array.from({ length: count }, (_, i) => i).filter((i) => i < PAGES.first || i >= count - PAGES.last);

const blocks = (html: string) => plainMarkup(html.replace(/<!--[\s\S]*?-->|<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/[\t\r\n]+/g, " ").replace(/<\/t[dh]\s*>/gi, "\t").replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h[1-6]|table|section|article|blockquote)\s*>/gi, "\n"))
  .split("\n").map((line) => line.replace(/ {2,}/g, " ").replace(/ ?\t ?/g, "\t").trim()).filter((line, i, all) => line.trim() || all[i - 1]?.trim()).join("\n");

const byteText = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);
const latin = (bytes: Uint8Array) => { let out = ""; for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192)); return out; };
function decoded(body: string, how: string, charset: string): string {
  let raw = body;
  if (/base64/i.test(how)) { try { raw = atob(body.replace(/[^a-z0-9+/=]/gi, "")); } catch { return ""; } }
  else if (/quoted-printable/i.test(how)) raw = body.replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
  try { return new TextDecoder(charset || "utf-8").decode(byteText(raw)); } catch { return new TextDecoder().decode(byteText(raw)); }
}
/** The words of a mail: who, when and what about, then its text. Attached files are not looked into. */
function mailText(raw: string): string {
  const parts: { type: string; text: string }[] = [];
  const cut = (text: string) => { const at = /\r?\n\r?\n/.exec(text); return at ? { head: text.slice(0, at.index).replace(/\r?\n[ \t]+/g, " "), body: text.slice(at.index + at[0].length) } : { head: text, body: "" }; };
  const field = (head: string, name: string) => new RegExp(`^${name}:[ \\t]*(.{0,1000})`, "im").exec(head)?.[1]?.trim() ?? "";
  const walk = (text: string, depth: number) => {
    const { head, body } = cut(text), type = field(head, "content-type") || "text/plain", edge = /boundary="?([^";\s]{1,100})/i.exec(type)?.[1];
    if (/^multipart\//i.test(type) && edge && depth < 5) { for (const part of body.split(`--${edge}`).slice(1, 40)) if (!part.startsWith("--")) walk(part.replace(/^\r?\n/, ""), depth + 1); return; }
    if (!/^text\/(?:plain|html)/i.test(type) || /attachment/i.test(field(head, "content-disposition"))) return;
    parts.push({ type: /html/i.test(type) ? "html" : "plain", text: decoded(body, field(head, "content-transfer-encoding"), /charset="?([\w-]{2,40})/i.exec(type)?.[1] ?? "") });
  };
  walk(raw, 0);
  const { head } = cut(raw), best = parts.find((p) => p.type === "plain" && p.text.trim()) ?? parts.find((p) => p.type === "html");
  const lines = ["From", "To", "Subject", "Date"].flatMap((name) => { const v = mailWords(field(head, name)); return v ? [`${name}: ${v}`] : []; });
  return `${lines.join("\n")}\n\n${best ? (best.type === "html" ? blocks(best.text) : best.text) : ""}`;
}
/** A text file's words, laid out in lines; nothing when it is not text. */
export function textOfFile(name: string, bytes: Uint8Array): string | undefined {
  const how = ending(name);
  if (how === "eml") return bytes.includes(0) ? undefined : mailText(latin(bytes));
  const text = readWords(bytes);
  if (text === undefined) return undefined;
  const plain = text.replace(/^\uFEFF/, "");
  // Without the marks that make a note bold: "**From:** Alder House" is a label and a name.
  return how === "html" || how === "htm" ? blocks(text) : how === "md" || how === "markdown" ? plain.replace(/\*\*|__/g, "").replace(/^#{1,6} /gm, "") : plain;
}
