// Where a capture goes in a note that is there already: under a heading or at the end, joining the quote before it when both
// come from the same place. Pure. Apart from capture.ts, whose rules Notes' worker shares: nothing here runs in the worker.
import { MAX_TEXT, closeCode, provenanceLine } from "../core";
import { headingsOf, type Heading } from "../outline/headings";
import { endBeforeList } from "../sources/list";
import { citesOf } from "../sources/parse";
import { TOO_LONG, appendBlock, appendedText, citation, cleanLine, docCitation, kept, type Capture, type CaptureMode } from "./capture";

/** The headings of a note a capture can be added under; none for a note with fewer than two, where its end is the only place. */
export function headingsToAddUnder(text: string): Heading[] {
  // The heading of the note's own source list is not a place to add words under.
  const list = endBeforeList(text), found = headingsOf(text).filter((h) => h.at < list);
  return found.length >= 2 ? found : [];
}

/**
 * A quote from the very place the text's last quote came from joins that quote above their one citation, so ten quotes from
 * a page read as ten quotes and one source. Only for a plain quote (a line of the person's own belongs to its own citation),
 * and only when the last lines are a quote and the same citation to the letter: the same page of a PDF too. The citation
 * stays the last line, where Stream (the Agent app) reads it. Null when there is nothing to join.
 */
export function joinedText(current: string, c: Capture, mode: CaptureMode, line: string): string | null {
  if (mode !== "clip" || c.quoted || c.code || cleanLine(line)) return null;
  const cite = c.doc ? docCitation(c) : provenanceLine(citation(c)), text = current.trimEnd();
  if (!cite || !text.endsWith(`\n${cite}`)) return null;
  const n = text.split("\n").length - 1, own = citesOf(text).find((k) => k.form === "source" && k.line === n)?.quotes.at(-1);
  const head = text.slice(0, -cite.length).trimEnd();
  if (!own || own.to !== head.split("\n").length - 1) return null;
  return `${head}\n\n${kept(c, mode)}\n\n${cite}`;
}

/**
 * A note's text with a capture added: under the heading that starts at `under`, after what stands there and before the next
 * heading, or at the end of the note, before a source list that closes it (sources/list.ts). Throws `TOO_LONG`.
 */
export function addedText(current: string, c: Capture, mode: CaptureMode, line: string, under?: number): string {
  const next = under === undefined ? undefined : headingsOf(current).find((h) => h.at > under)?.at;
  const at = next ?? endBeforeList(current), head = current.slice(0, at), tail = current.slice(at);
  const added = joinedText(head, c, mode, line) ?? appendedText(closeCode(head), appendBlock(c, mode, line));
  const all = tail.trim() ? `${added}\n\n${tail}` : added;
  if (all.length > MAX_TEXT) throw new Error(TOO_LONG);
  return all;
}
