// "Put on a board" in a note's More menu (docs/design/cross-app-flow.md, "Put on a board from research apps"): the note taken apart into
// stickies in Canvas, a group for each heading. A quote goes with the page or PDF it came from; anything else can open the note
// again. This is a copy of the words: "Also on…" (Labs, One surface) is what keeps a whole note the same in two places. The note itself
// is named too (`thing`), so a Canvas with "Cards from your other apps" on puts it down as one live card, on the person's own board.
import { boardHandoff, boardLeftOut, boardQuote, boardSections, mini, parseSource, putOnBoard, type BoardNote, type BoardPutInput, type SourceRef } from "@mini/sdk";
import { withoutFilePlaces } from "../files/model";
import { atQuote, citesOf, readSource, sourceAtLine } from "./parse";

const MARKED = /^\s{0,3}(?:>|[-*+]\s|\d{1,9}[.)]\s|\||```|~~~)/;
/** A line of tags alone files the note; it says nothing on a board. */
const TAGS = /^(?:#[\p{L}\p{N}_/-]+\s*)+$/u;
const SAID = /^\s{0,3}>\s?(?:—|–|--)\s*Source:\s*\S/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/;

/** The note's own text with its title taken off, line for line: the title names the board already. A list or a quote is no title. */
function body(text: string): string[] {
  const lines = withoutFilePlaces(text).split("\n"), first = lines.findIndex((l) => l.trim());
  if (first >= 0 && !MARKED.test(lines[first] ?? "")) lines[first] = "";
  return lines;
}

/** Whether anything stands under the title: a cheap look, so the row is only there when there is something to put on a board. */
export const hasBody = (text: string): boolean => body(text).some((l) => /[\p{L}\p{N}]/u.test(l) && !TAGS.test(l.trim()));

/** The place a line of a source list names: a link that is all there is on it, or, under "Sources", a PDF. */
function named(line: string, listed: boolean): SourceRef | null {
  const words = line.replace(ITEM, "").trim().replace(/^(\[.*\]\(\S+\)) · \S+$/, "$1");
  return /^(?:\[|https?:)/i.test(words) || listed ? readSource(words)?.place ?? null : null;
}

/** What the note puts on a board, or null with nothing under its title. `id` is left out for a note its id cannot open again (a team's). */
export function noteBoard(text: string, title: string, id?: string): BoardPutInput | null {
  const lines = body(text), cites = citesOf(text), note = id ? parseSource({ kind: "note", id, title }) : null;
  // The line that names a source becomes the way back on the stickies of its quotes, not a sticky.
  for (const c of cites) lines[c.line] = "";
  // Nor does one that only says it in words ("Source: Harbours · via Canvas", a chat): it is not something the note says.
  lines.forEach((l, i) => { if (SAID.test(l)) lines[i] = ""; });
  const groups = boardSections(lines.join("\n")).map((s) => ({
    title: s.title || title,
    items: s.items.filter((i) => i.kind !== "text" || !TAGS.test(i.text)).map((i): BoardNote => {
      if (i.kind === "quote") {
        const at = sourceAtLine(cites, i.from);
        return at?.quote ? { text: boardQuote(at.quote.text), from: atQuote(at.cite, at.quote) } : { text: boardQuote(i.text), from: note };
      }
      return { text: i.text, from: (i.from === i.to && i.kind !== "code" && named(lines[i.from] ?? "", /^sources$/i.test(s.title))) || note };
    }),
  })).filter((g) => g.items.length > 0);
  return groups.length ? { from: "notes", title, groups, ...(id ? { thing: { kind: "note", id, title } } : {}) } : null;
}

let sending = false;
/** Open Canvas with it, on the person's press; what kept it here, or what was left out, is said. */
export async function putNoteOnBoard(input: BoardPutInput | null): Promise<void> {
  if (sending) return;
  const put = input && boardHandoff(input);
  if (!put) { void mini.ui.toast("There are no words under the title to put on a board."); return; }
  sending = true;
  try {
    const sent = await putOnBoard(mini, put);
    if (!sent.ok) void mini.ui.toastError(sent.message);
    else if (put.left) void mini.ui.toast(boardLeftOut(put.left));
  } finally { sending = false; }
}
