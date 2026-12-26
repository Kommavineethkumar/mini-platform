// "3 ticked" beside a note's open to-dos: use the list again, or take the finished ones out. One Undo puts the note back.
import { useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, MenuItem, Popover, RollingNumber } from "@mini/kit";
import { tickedCount, untickAll, withoutTicked } from "./listAgain";

/** The label of the toast's button; the shell sends it back as `command toast.action`. */
const UNDO = "Undo";

export interface ListAgain {
  /** Whether the note open now is still `noteId` with exactly `text`. */
  untouched: (noteId: string | null, text: string) => boolean;
  /** Write the note, the way typing in it does. */
  write: (text: string) => void;
}

/** How a change is written when not the way of `ListAgain.write`, and what is said once it is taken back. */
export interface ChangeWords { back?: string; write?: () => void }

/** The last change made here (the ticked to-dos, or code taken from its file, code/useCodeCards.ts), so the toast's Undo can take it back. Any other change with an Undo of its own calls `forget`. */
export function useListAgain({ untouched, write }: ListAgain) {
  const last = useRef<{ noteId: string | null; before: string; after: string; back: string } | null>(null);
  return {
    /** Answers whether the note was changed. */
    change: (noteId: string | null, before: string, after: string, said: string, { back = "The list is back as it was", write: own }: ChangeWords = {}): boolean => {
      if (after === before || !untouched(noteId, before)) return false;
      last.current = { noteId, before, after, back };
      if (own) own(); else write(after);
      void mini.ui.toast(said, UNDO);
      return true;
    },
    forget: () => { last.current = null; },
    /** Whether the Undo that was pressed was about this. */
    undo: (): boolean => {
      const it = last.current;
      if (!it) return false;
      last.current = null;
      if (untouched(it.noteId, it.after)) { write(it.before); void mini.ui.toast(it.back); }
      else void mini.ui.toast("The note is closed or has changed since, so it was left as it is.");
      return true;
    },
  };
}

const things = (n: number) => (n === 1 ? "1 to-do" : `${n} to-dos`);

export function TickedMenu({ noteId, text, onChange, onGo }: { noteId: string | null; text: string; onChange: ReturnType<typeof useListAgain>["change"]; /** Go through the list one step at a time (labs). Absent: not offered. */ onGo?: (() => void) | undefined }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const count = tickedCount(text);
  if (!count) return null;
  const pick = (next: string, said: string) => { setAt(null); onChange(noteId, text, next, said); };
  return (
    <span class="ticked">
      <Button size="sm" kind="ghost" haspopup="menu" expanded={!!at} label={`${count} ticked. Use the list again or remove them`}
        onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: b.left, y: b.bottom + 4 }); }}>
        <span><RollingNumber value={count} /> ticked</span> <Icon name="down" size={12} />
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} width={240} label="Ticked to-dos" onClose={() => setAt(null)}>
          <MenuItem icon="refresh" sub="Start the same list again" onClick={() => pick(untickAll(text), `Unticked ${things(count)}`)}>Untick all</MenuItem>
          <MenuItem icon="trash" sub="Keep only what is left to do" onClick={() => {
            const next = withoutTicked(text);
            // Those with something still open under them stay.
            const gone = count - tickedCount(next);
            if (gone) pick(next, `Removed ${things(gone)}`);
            else { setAt(null); void mini.ui.toast("Each ticked to-do still has an open one under it, so they were all kept."); }
          }}>Remove ticked</MenuItem>
          {onGo && <MenuItem icon="play" sub="One step at a time" onClick={() => { setAt(null); setTimeout(onGo, 0); }}>Go through this list…</MenuItem>}
        </Popover>
      )}
    </span>
  );
}
