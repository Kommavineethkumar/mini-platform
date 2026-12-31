// "Ask a table in a note" (labs, `labsTableAsk`), the part that is always there: which tables of the preview get a card, and
// how a kept answer goes into the note. The card itself (TableCard.tsx, with the question engine behind it) is fetched when the
// switch is on and a note with a table is on screen, never before; until it is there the table is drawn as it always was.
import type { ComponentChildren, VNode } from "preact";
import { useCallback, useEffect, useReducer, useRef } from "preact/hooks";
import type { Edit } from "../insert/rules";
import { applyEdit } from "../insert/textEdit";
import type { MarkdownTable } from "../markdown";
import type { Ref } from "../ui/types";

export interface TableCardProps {
  table: MarkdownTable;
  /**
   * Put `edit`, worked out from the note's text as it is now, into the note. Answers how to take it back, or null when the
   * note moved on meanwhile. Left out where the text is not the person's alone to change.
   */
  onKeep?: (edit: (text: string) => Edit) => Kept | null;
}
/** What was put into the note: taken back while the note is still as that left it. */
export interface Kept { back(): void; /** Whether it is; once written over or undone in the text, there is nothing here to take back. */ holds(): boolean }

type Card = (p: TableCardProps) => VNode;
let Loaded: Card | undefined, coming: Promise<void> | undefined;
const load = (): Promise<void> => (coming ??= import("./TableCard").then((m) => { Loaded = m.TableCard; }, () => { coming = undefined; }));

function Slot(p: TableCardProps) {
  const [, paint] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (Loaded) return;
    let here = true;
    void load().then(() => { if (here) paint(0); });
    return () => { here = false; };
  }, []);
  return Loaded ? <Loaded {...p} /> : p.table.plain;
}

export interface TableCardArgs {
  on: boolean;
  /** Changes when another note is shown, and not when a new note gets its id: what was asked belongs to the note on screen. */
  visit: number;
  /** The text the preview was drawn from. */
  text: string;
  draft: string;
  taRef: Ref<HTMLTextAreaElement | null>;
  composition: Ref<HTMLTextAreaElement | null>;
  /** The note is shared, view only, being deleted, or has two versions to choose from. */
  fixed: boolean;
  onInput: (text: string) => void;
}

/** What the preview draws its tables with; nothing while the switch is off. */
export function useTableCard({ on, visit, text, draft, taRef, composition, fixed, onInput }: TableCardArgs): ((t: MarkdownTable) => ComponentChildren) | undefined {
  const live = useRef({ text, draft, fixed, onInput });
  live.current = { text, draft, fixed, onInput };
  const keep = useCallback((edit: (text: string) => Edit): Kept | null => {
    const now = () => taRef.current?.value ?? live.current.draft, before = now();
    // The card's lines are those of the text that drew it.
    if (live.current.fixed || composition.current || before !== live.current.text) return null;
    const e = edit(before), after = write(before, e);
    let came = false; // without a text box the note has it a moment later
    return {
      holds: () => now() === after ? (came = true) : !came,
      back: () => {
        if (live.current.fixed || composition.current || now() !== after) return;
        write(after, { from: e.from, to: e.from + e.insert.length, insert: before.slice(e.from, e.to), selFrom: e.from, selTo: e.from });
      },
    };
    /** The way typing does it: through the text box where there is one, so that its own Undo has the step too. */
    function write(was: string, change: Edit): string {
      const ta = taRef.current;
      if (!ta) { const next = was.slice(0, change.from) + change.insert + was.slice(change.to); live.current.onInput(next); return next; }
      const at = [ta.selectionStart, ta.selectionEnd] as const, top = ta.scrollTop, back = document.activeElement as HTMLElement | null;
      applyEdit(ta, change);
      ta.setSelectionRange(Math.min(at[0], ta.value.length), Math.min(at[1], ta.value.length));
      ta.scrollTop = top;
      if (back?.isConnected && back !== ta) back.focus({ preventScroll: true });
      return ta.value;
    }
  }, [taRef, composition]);
  const draw = useCallback((t: MarkdownTable) => (t.rows.length > 1 ? <Slot key={`${visit}:${t.key}`} table={t} onKeep={fixed ? undefined : keep} /> : t.plain), [visit, fixed, keep]);
  return on ? draw : undefined;
}
