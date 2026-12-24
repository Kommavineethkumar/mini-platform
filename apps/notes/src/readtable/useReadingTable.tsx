// The reading table of the open note (labs, `labsReadingTable`): draws it in Preview (ReadingTableCard.tsx), and keeps this device's
// list of tables (index.ts) the same as the note, so a row written by hand or by a teammate is offered while reading as well. Any
// other table goes to `plain`, which is what draws tables without this.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { SourceRef } from "@mini/sdk";
import { titleOf } from "../core";
import type { MarkdownTable } from "../markdown";
import { rowsNow, type TableRecord, type TableRow } from "./index";
import { keepTable } from "./keep";
import { isReadingTable, readingTableIn } from "./model";
import { ReadingTableCard } from "./ReadingTableCard";

export interface ReadingTableArgs {
  on: boolean;
  noteId: string | null;
  /** The text the preview was drawn from, and the note's text now. */
  text: string; draft: string;
  /** Not the person's to change now. */
  fixed: boolean;
  home: Pick<TableRecord, "room" | "team" | "project">;
  onInput(text: string): void;
  onOpen(source: SourceRef): void;
  plain?: (t: MarkdownTable) => ComponentChildren;
}
const NONE: readonly TableRow[] = [];

export function useReadingTable({ on, noteId, text, draft, fixed, home, onInput, onOpen, plain }: ReadingTableArgs): ((t: MarkdownTable) => ComponentChildren) | undefined {
  const [known, setKnown] = useState<{ id: string; rows: readonly TableRow[] } | null>(null);
  const live = useRef({ text, draft, onInput, onOpen }); live.current = { text, draft, onInput, onOpen };
  const place = JSON.stringify(home), maybe = on && noteId !== null && /^\s*\|\s*Source\s*\|/m.test(text);
  useEffect(() => {
    if (!maybe || !noteId) return;
    // After the typing: the note is read whole.
    const timer = setTimeout(() => {
      const now = readingTableIn(live.current.text), title = titleOf(live.current.text);
      if (!now) return;
      void keepTable(noteId, (was) => {
        const rows = rowsNow(now, was?.rows ?? []);
        setKnown({ id: noteId, rows });
        return { noteId, title, at: was?.at ?? Date.now(), rows, ...(JSON.parse(place) as ReadingTableArgs["home"]) };
      }).catch(() => { /* it is offered again the next time the note is open */ });
    }, 300);
    return () => clearTimeout(timer);
  }, [maybe, noteId, text, place]);
  useEffect(() => (on ? mini.on("context", () => setKnown(null)) : undefined), [on]);

  const change = useCallback((fn: (text: string) => string | null): boolean => {
    const { text: drawn, draft: now, onInput: put } = live.current, next = drawn === now ? fn(now) : null;
    if (next === null) return false;
    put(next);
    return true;
  }, []);
  const open = useCallback((s: SourceRef) => live.current.onOpen(s), []);
  const rows = known?.id === noteId ? known.rows : NONE;
  const draw = useCallback((t: MarkdownTable): ComponentChildren => {
    // One in a note: the first, which is the one words are added to.
    const mine = isReadingTable(t.head.map((h) => h.raw), t.rows.map((r) => r[0]?.raw ?? "")) && text.slice(0, readingTableIn(text)?.table.from ?? -1).split("\n").length - 1 === t.line;
    return mine ? <ReadingTableCard key={`rt:${noteId}:${t.line}`} table={t} text={text} known={rows} onOpen={open} onChange={fixed ? undefined : change} /> : plain ? plain(t) : t.plain;
  }, [text, noteId, rows, fixed, plain, open, change]);
  return on ? draw : plain;
}
