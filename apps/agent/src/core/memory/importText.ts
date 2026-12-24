// Memory import (paste): turn a list copied from another assistant into short notes, and say what happened in one
// plain sentence. Pure: no I/O, no model, no engine. The notes stay in the pasted words; nothing is rewritten.
import { IMPORT_MAX_NOTES, MAX_TEXT } from "./limits";
import { normalize } from "./helpers";
import type { ImportSummary } from "./types";

/** The reason shown on every pasted suggestion. */
export const PASTE_HOLD = "Pasted from another assistant. Check it before Mini keeps it.";

export interface SplitResult {
  notes: string[];
  /** Pieces that were still over the limit after splitting at sentence ends (dropped, counted). */
  tooLong: number;
  /** Notes past the per-paste cap, not read. */
  moreNotRead: number;
  /** Repeats within the paste itself. */
  duplicatesInPaste: number;
}

const MARKER = /^\s*(?:[-*•]|\d{1,3}[.)])\s+/;
const DATES = [
  /^\[\d{4}-\d{2}-\d{2}\]\s*[-–:]?\s*/,
  /^\d{4}-\d{2}-\d{2}\s*[:\-–]\s*/,
  /^\([A-Za-z]{3,9}\.? \d{4}\)\s*[-–:]?\s*/,
  /^[A-Za-z]{3,9}\.? \d{1,2}, \d{4}\s*[-–:]\s*/,
];
const FENCE = /^```/;
const HEADING = /^#{1,6}(\s|$)/;
const RULE = /^(?:[-*_=]\s*){3,}$/;
const PREAMBLE = /^(?:here(?:'s| is| are)\b|this is what\b|what i (?:remember|know)\b)[^.!?]*$/i;
/** Control characters become spaces (tabs and line ends were spaces already); done by code, not a pattern, to keep the lint count down. */
function plain(line: string): string {
  let out = "";
  for (const ch of line) out += ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch;
  return out;
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

function strip(line: string): string {
  let t = plain(line).replace(/\s+/g, " ").trim();
  t = t.replace(MARKER, "");
  for (const d of DATES) {
    if (d.test(t)) {
      t = t.replace(d, "");
      break;
    }
  }
  return t.replace(MARKER, "").trim();
}

/** Sentences packed into pieces of at most MAX_TEXT; a single sentence over the limit is returned as is (the caller counts it). */
function pieces(text: string): string[] {
  if (text.length <= MAX_TEXT) return [text];
  const out: string[] = [];
  let cur = "";
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    if (cur && cur.length + 1 + s.length > MAX_TEXT) {
      out.push(cur);
      cur = s;
    } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push(cur);
  return out;
}

export function splitPaste(raw: string): SplitResult {
  const notes: string[] = [];
  const seen = new Set<string>();
  let tooLong = 0;
  let moreNotRead = 0;
  let duplicatesInPaste = 0;
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    const head = line.trim();
    if (!head || FENCE.test(head) || HEADING.test(head) || RULE.test(head) || head.endsWith(":")) continue;
    const text = strip(head);
    if (!text || text.endsWith(":") || PREAMBLE.test(text)) continue;
    for (const piece of pieces(text)) {
      if (piece.length > MAX_TEXT) {
        tooLong++;
        continue;
      }
      if (words(piece) < 3) continue;
      const key = normalize(piece);
      if (seen.has(key)) {
        duplicatesInPaste++;
        continue;
      }
      seen.add(key);
      if (notes.length >= IMPORT_MAX_NOTES) moreNotRead++;
      else notes.push(piece);
    }
  }
  return { notes, tooLong, moreNotRead, duplicatesInPaste };
}

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The one sentence the person reads after an import: counts and reasons, never the text of a note that was left out. */
export function importWords(s: ImportSummary): string {
  if (s.stopped === "too_long") return "That is too long to read at once. Paste it in parts.";
  if (s.stopped === "empty") return "Nothing in that looked like a note to keep. Paste one note per line.";
  const out: string[] = [s.added > 0 ? `Added ${n(s.added, "note", "notes")} under To check. Look at each one before Mini keeps it.` : "Nothing new was added."];
  const l = s.leftOut;
  const left: string[] = [];
  if (s.already) left.push(`${s.already} already in Memory`);
  if (l.credential) left.push(`${l.credential} looked like ${l.credential === 1 ? "a password or key" : "passwords or keys"}`);
  if (l.sensitive) left.push(`${l.sensitive} about a private topic (add ${l.sensitive === 1 ? "it" : "them"} yourself if you want ${l.sensitive === 1 ? "it" : "them"} kept)`);
  if (l.injection) left.push(`${l.injection} read like ${l.injection === 1 ? "an instruction" : "instructions"}`);
  if (l.declined) left.push(`${l.declined} you said no to earlier`);
  if (l.tooLong) left.push(`${l.tooLong} ${l.tooLong === 1 ? "was" : "were"} too long`);
  if (l.other) left.push(`${l.other} could not be read`);
  if (left.length) out.push(`Left out: ${left.join(", ")}.`);
  if (s.stopped === "off") out.push("Memory was turned off, so the rest was not added.");
  if (s.stopped === "limit") out.push(`Memory is full here, so ${s.notDone} ${s.notDone === 1 ? "was" : "were"} not added. Forget some notes first.`);
  if (s.moreNotRead) out.push(`${s.moreNotRead} more ${s.moreNotRead === 1 ? "was" : "were"} not read. Paste ${s.moreNotRead === 1 ? "it" : "them"} again after you have checked these.`);
  return out.join(" ");
}
