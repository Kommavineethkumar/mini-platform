// "Take notes beside this" for the open PDF (@mini/sdk/readingNote): the row that opens its note, and "Add to “…”" for the words
// selected on its pages, in the More menu and on Mini's card beside the selection. The Reader hands Notes the words, the PDF's
// title, path and page, and nothing else of it; Notes keeps the choice and writes. A PDF picked from the computer has no path to
// come back to, so it is not offered.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { addToTableWords, addToWords, readingNotes, type Reading, type ReadingNotesHost } from "@mini/sdk/readingNote";
import { SELECTION_ADD } from "@mini/sdk/selection";
import { MAX_SHARED_TEXT, upTo } from "../notesHandoff";

export interface ReadingDoc { path: string; title: string; page: number; web?: string }
/** The words selected on the pages, and the first page they are on; `source` is how the Reader cites them: the title and page. */
export interface Chosen { text: string; from: number; source?: string }

/** A page breaks its lines at the margin, not where a sentence ends; an empty line is a new paragraph. */
export const paragraphsOf = (text: string): string => upTo(text.split(/\n[ \t]*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n\n"), MAX_SHARED_TEXT);

/** The PDF as Notes takes it, at `page`. Null without a path. Pure. */
export const readingFor = (d: ReadingDoc, page = d.page): Reading | null => (d.path ? { path: d.path, page, title: d.title.slice(0, 200), ...(d.web ? { web: d.web } : {}) } : null);

const contextKey = (): string => { const c = (mini as Partial<typeof mini>).context; return JSON.stringify([c?.account, c?.workspace, c?.project]); };

export interface ReadingNoteRows { /** Open the note beside the PDF. */ open?: () => void; /** The words now selected can go in this note. */ add?: { words: string; run(): void }; /** Or in a reading table with a row for this PDF: the column is asked there. */ table?: { words: string; run(): void } }

/** `wanted`: a menu is open that would show the row for the words. */
export function useReadingNote(doc: ReadingDoc, chosen: () => Chosen | null, wanted: boolean, host: ReadingNotesHost = mini as unknown as ReadingNotesHost): ReadingNoteRows {
  const [, draw] = useState(0);
  const last = useRef({ doc, chosen }); last.current = { doc, chosen };
  const notes = useMemo(() => readingNotes(host, () => {
    draw((n) => n + 1);
    // Words may be selected already: the card beside them is told of the note the same way as of a new selection.
    document.dispatchEvent(new Event("selectionchange"));
  }), []);
  // Another workspace or project has notes of its own: what was heard in the last one is not said here.
  const where = useRef(contextKey());
  const here = () => { const k = contextKey(); if (k !== where.current) { where.current = k; notes.forget(); } };
  here();
  const take = (): { r: Reading; words: string } | null => {
    const { doc: d, chosen: pick } = last.current, at = pick(), words = at && paragraphsOf(at.text), r = at && readingFor(d, at.from);
    return r && words ? { r, words } : null;
  };
  const add = async (): Promise<{ ok: boolean }> => { const t = take(); return { ok: !!t && await notes.add(t.r, t.words) }; };
  const toTable = (): { ok: boolean } => { const t = take(); return { ok: !!t && notes.addToTable(t.r, t.words) }; };
  useEffect(() => {
    const m = mini as Partial<typeof mini>;
    const offFrom = m.ui?.selectionFrom?.(({ editable }) => {
      const { doc: d, chosen: pick } = last.current;
      here();
      // Only words of the PDF itself: not a name in the sidebar, a comment or a search.
      const at = editable ? null : pick();
      if (!at) return null;
      const note = d.path ? notes.at(readingFor(d)) ?? notes.table(readingFor(d)) : null;
      // What is saved from the card says which PDF and page it is from, as from the More menu.
      if (!note && !at.source) return null;
      return { ...(at.source ? { title: at.source } : {}), ...(note ? { addTo: { name: note.title || "Untitled", ...(note.team ? { shared: true } : {}) } } : {}) };
    });
    const offAdd = m.handle?.(SELECTION_ADD, () => { const r = readingFor(last.current.doc); return !notes.at(r, true) && notes.table(r) ? toTable() : add(); });
    return () => { offFrom?.(); offAdd?.(); notes.stop(); };
  }, []);
  // Notes is asked only once words are selected, or the menu is open on some: opening a PDF tells it nothing.
  useEffect(() => { if (wanted && doc.path) void notes.look(readingFor(last.current.doc)); }, [doc.path, wanted]);
  const r = readingFor(doc);
  if (!r) return {};
  const note = notes.at(r, true), table = notes.table(r);
  return { open: () => notes.open(r), ...(note ? { add: { words: addToWords(note), run: () => void add() } } : {}), ...(table ? { table: { words: addToTableWords(table), run: () => void toTable() } } : {}) };
}
