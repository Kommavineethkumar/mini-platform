// Evernote's export (.enex): XML with one `<note>` after another, each with its page as text and its attachments in base64 inside.
// The file can be hundreds of megabytes of attachments, so its bytes are walked and the attachments passed by: only the rest
// of each note is ever text. The parser never sees the file's head, so what a DOCTYPE declares is never read.
// The shape is written from memory of Evernote's export format 4 and of files of version 10; nothing here was fetched.
import { safeUrl } from "../core";
import { enmlText, PAGE_MOST } from "./html";
import type { Mentions } from "./links";

export interface EvernoteNote { title: string; text: string; tags: string[]; createdAt?: number; updatedAt?: number; reminder: boolean }
export type EvernotePiece = { note: EvernoteNote } | { left: string; reason: "damaged" | "long" | "empty" };

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const NOTE = ascii("<note>"), NOTE_ATTR = ascii("<note "), END = ascii("</note>"), RES = ascii("<resource>"), RES_ATTR = ascii("<resource "), RES_END = ascii("</resource>"), CDATA = ascii("<![CDATA["), ENTITY = ascii("<!ENTITY");
const LT = 0x3c, CLOSE = 0x5d, GT = 0x3e;

const at = (b: Uint8Array, i: number, word: number[]): boolean => {
  for (let k = 0; k < word.length; k++) if (b[i + k] !== word[k]) return false;
  return true;
};
/** Just past the `]]>` that ends the CDATA begun before `i`, or -1. */
function pastCdata(b: Uint8Array, i: number): number {
  for (let p = b.indexOf(CLOSE, i); p >= 0; p = b.indexOf(CLOSE, p + 1)) if (b[p + 1] === CLOSE && b[p + 2] === GT) return p + 3;
  return -1;
}

export const isEvernote = (b: Uint8Array): boolean => new TextDecoder().decode(b.subarray(0, 2_000)).includes("<en-export");
/** A file that declares its own names for things: no export does, and reading one could unfold it without end. */
export function declaresEntities(b: Uint8Array): boolean {
  const first = b.indexOf(LT);
  for (let i = first; i >= 0 && !at(b, i, NOTE) && !at(b, i, NOTE_ATTR); i = b.indexOf(LT, i + 1)) if (at(b, i, ENTITY)) return true;
  return false;
}

/** Each note's own XML, its attachments left out and its page taken apart from it. */
export function* noteParts(b: Uint8Array): Generator<{ xml: string; page: string; cut: boolean }> {
  const text = new TextDecoder();
  for (let i = b.indexOf(LT); i >= 0; i = b.indexOf(LT, i + 1)) {
    if (!at(b, i, NOTE) && !at(b, i, NOTE_ATTR)) continue;
    let xml = "", page = "", from = i, p = b.indexOf(LT, i + 1), cut = true;
    while (p >= 0) {
      if (at(b, p, END)) { xml += text.decode(b.subarray(from, p + END.length)); cut = false; break; }
      if (at(b, p, CDATA)) {
        const end = pastCdata(b, p);
        if (end < 0) { p = -1; break; }
        xml += text.decode(b.subarray(from, p));
        // The note's own page is the longest of them; a drawing's recognised words are inside an attachment.
        if (end - p <= PAGE_MOST * 3) { const said = text.decode(b.subarray(p + CDATA.length, end - 3)); if (said.length > page.length) page = said; }
        else page = "\u0000".repeat(PAGE_MOST + 1);
        from = end;
        p = b.indexOf(LT, end);
        continue;
      }
      if (at(b, p, RES) || at(b, p, RES_ATTR)) {
        xml += text.decode(b.subarray(from, p));
        let q = p;
        while (q >= 0 && !at(b, q, RES_END)) q = at(b, q, CDATA) ? pastCdata(b, q) : b.indexOf(LT, q + 1);
        if (q < 0) { p = -1; break; }
        from = q + RES_END.length;
        p = b.indexOf(LT, from);
        continue;
      }
      p = b.indexOf(LT, p + 1);
    }
    yield { xml, page, cut };
    if (cut) return;
    i = p;
  }
}

/** `20260131T093000Z`. */
export function evernoteTime(raw: string): number | undefined {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(raw.trim());
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  return Date.UTC(y ?? 0, (mo ?? 1) - 1, d, h, mi, s);
}

export function readEvernote(part: { xml: string; page: string; cut: boolean }, seen: Mentions & { locked: number }): EvernotePiece {
  if (part.cut) return { left: "The last note", reason: "damaged" };
  const doc = new DOMParser().parseFromString(part.xml, "text/xml"), root = doc.documentElement;
  if (!root || root.localName !== "note" || doc.getElementsByTagName("parsererror").length) return { left: "A note", reason: "damaged" };
  const own = (name: string, inside: Element = root): Element[] => [...inside.children].filter((c) => c.localName === name);
  const said = (name: string, inside?: Element): string => own(name, inside)[0]?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const title = said("title");
  if (part.page.length > PAGE_MOST) return { left: title || "A note", reason: "long" };
  const words = enmlText(part.page || (own("content")[0]?.textContent ?? ""), seen);
  // Tasks made in newer versions stand beside the page, not in it.
  const tasks = own("task").flatMap((t) => (said("title", t) ? [`- [${/^(completed|done)$/i.test(said("taskStatus", t)) ? "x" : " "}] ${said("title", t)}`] : []));
  const attributes = own("note-attributes")[0], source = attributes ? safeUrl(said("source-url", attributes)) : null;
  const text = [words, tasks.join("\n"), source ? `Source: ${source}` : ""].filter((s) => s.trim()).join("\n\n");
  if (!text && !title) return { left: "Untitled", reason: "empty" };
  const createdAt = evernoteTime(said("created")), updatedAt = evernoteTime(said("updated"));
  return { note: {
    title, text, tags: own("tag").map((t) => t.textContent?.trim() ?? "").filter(Boolean),
    ...(createdAt === undefined ? {} : { createdAt }), ...(updatedAt === undefined ? {} : { updatedAt }),
    reminder: !!attributes && !!said("reminder-time", attributes),
  } };
}
