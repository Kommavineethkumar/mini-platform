// The note a person is collecting in: passages of pages and PDFs, kept one after another. The first is saved with the capture sheet,
// which remembers the note it went to; after that `notes.collect.v1` adds each next one with one press in the app it is read in.
//
// Remembered on this device, per workspace: the note's id and when it was last added to, and where in the note the last passage
// went, as a place, a length and a mark of it (never its words), so that Undo takes out that passage and nothing else. A note nobody
// has added to for two weeks is no longer offered, and neither is one in Trash. Pure: the worker and the sheet do the storing.
import { citesOf, readSource } from "../sources/parse";
import { provenanceLine } from "../core";
import { addedText } from "./add";
import { citation, defaultMode, docCitation, kept, parseCapture, type Capture, type CaptureMode } from "./capture";

/** Per-workspace `storage.kv`. */
export const COLLECT_KEY = "collecting.v1";
export const COLLECT_FOR_MS = 14 * 86_400_000;

/** What the last passage put in the note: `text.slice(at, at + length)`, by its mark, in place of `gap` (blank space only). */
export interface Added { key: string; at: number; length: number; mark: string; gap: string }
export interface Collecting { id: string; at: number; added?: Added }

const int = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : -1);
export function readCollecting(raw: unknown, now = Date.now()): Collecting | null {
  const r = raw as { id?: unknown; at?: unknown; added?: Record<string, unknown> } | null | undefined;
  if (typeof r !== "object" || !r || typeof r.id !== "string" || !r.id || int(r.at) < 0 || now - int(r.at) > COLLECT_FOR_MS) return null;
  const a = r.added;
  const added = a && typeof a.key === "string" && typeof a.mark === "string" && typeof a.gap === "string" && !a.gap.trim() && int(a.at) >= 0 && int(a.length) > 0
    ? { key: a.key, at: int(a.at), length: int(a.length), mark: a.mark, gap: a.gap } : undefined;
  return { id: r.id, at: int(r.at), ...(added ? { added } : {}) };
}

/** A short mark of a text: enough to know it again, not to read it. */
export function markOf(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** What another app handed over to collect, read as the capture sheet reads a `share.text`. */
export function collectCapture(input: unknown, from: string | undefined): Capture | null {
  return parseCapture({ intent: "share.text", data: input, ...(from ? { from } : {}) });
}

const plain = (s: string) => s.replace(/^\s{0,3}>\s?/gm, "").replace(/\s+/g, " ").trim();
const placeOf = (cite: string): string => {
  const p = readSource(cite.replace(/^>\s*—\s*Source:\s*/, ""))?.place;
  return p?.kind === "page" ? p.url : p?.kind === "document" ? `${p.path}#${p.page ?? ""}` : "";
};

/** Whether a note holds this passage already: the same words, or words with these in them, from the same page or page of a PDF. */
export function holds(text: string, c: Capture, mode: CaptureMode = defaultMode(c)): boolean {
  const words = plain(kept(c, mode));
  if (!words) return false;
  if (mode !== "clip") return plain(text).includes(words);
  const place = placeOf(c.doc ? docCitation(c) : provenanceLine(citation(c)));
  if (!place) return plain(text).includes(words);
  return citesOf(text).some((k) => (k.place.kind === "page" ? k.place.url : k.place.kind === "document" ? `${k.place.path}#${k.place.page ?? ""}` : "") === place
    && k.quotes.some((q) => plain(q.text).includes(words)));
}

/** A note's text with the passage added, and what that put in. Throws when the note would be too long. */
export function collected(text: string, c: Capture, key: string): { text: string; added: Added } {
  const next = addedText(text, c, defaultMode(c), "");
  let at = 0;
  while (at < text.length && text[at] === next[at]) at++;
  let tail = 0;
  while (tail < text.length - at && text[text.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const put = next.slice(at, next.length - tail);
  return { text: next, added: { key, at, length: put.length, mark: markOf(put), gap: text.slice(at, text.length - tail) } };
}

export const NOT_AS_LEFT = "That note changed since, so nothing was taken out. Take the passage out in the note.";

/** The text without the passage that was added last, only while it stands there as it was put. Text added after it stays. */
export function withoutAdded(text: string, a: Added): string {
  if (markOf(text.slice(a.at, a.at + a.length)) !== a.mark) throw new Error(NOT_AS_LEFT);
  return text.slice(0, a.at) + a.gap + text.slice(a.at + a.length);
}
