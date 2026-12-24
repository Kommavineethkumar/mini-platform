// Writing the person's own blocks from the screen, shared by "Fit my tasks" (useFitTasks.ts) and "Plans that move with the day"
// (usePlansMove.ts): one write at a time, what could not be saved said in words, and one Undo for all of what was (undo.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import { write, type BlockRoom, type Change, type Written } from "./fitWrites";
import type { TaskBlock } from "./taskBlocks";

export interface BlockWritesArgs {
  /** Which schedule is open: what a write says belongs to the one it was made in. */
  place: string | null;
  roomNow: () => BlockRoom | null;
  /** Blocks were written: what to say, with an Undo that takes all of them back. */
  onWritten: (written: Written[], said: string) => void;
}
export interface BlockWrites {
  writing: boolean;
  /** The same at this very moment, not as it was last drawn. */
  writingNow: () => boolean;
  /** What just happened or could not, in words. */
  note: string | null;
  setNote: (note: string | null) => void;
  run: (changes: Change[], said: (n: number) => string, after?: (done: Written[]) => void) => Promise<void>;
  /** The version a block was read at: one that changed since is refused by the room, not written over. */
  changeOf: (b: Pick<TaskBlock, "id">, after: Change["after"]) => Change[];
}

export const blocksWord = (n: number): string => `${n} ${n === 1 ? "block" : "blocks"}`;

export function useBlockWrites(a: BlockWritesArgs): BlockWrites {
  const [note, setNote] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const busyNow = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const placeNow = useRef(a.place);
  placeNow.current = a.place;
  return {
    writing, writingNow: () => busyNow.current, note, setNote,
    run: async (changes, said, after) => {
      const room = a.roomNow();
      if (busyNow.current || changes.length === 0) return;
      if (!room) { setNote("Your Only me events are not available right now, so nothing was changed."); return; }
      busyNow.current = true;
      setWriting(true); setNote(null);
      const at = a.place;
      const { written, error } = await write(room, changes);
      busyNow.current = false;
      if (!alive.current) return;
      setWriting(false);
      if (placeNow.current !== at) return;
      after?.(written);
      if (written.length > 0) a.onWritten(written, said(written.length));
      if (written.length < changes.length) setNote(`${changes.length === 1 ? "That" : `${changes.length - written.length} of ${blocksWord(changes.length)}`} could not be saved${error instanceof Error ? `: ${error.message}` : "."}`);
    },
    changeOf: (b, after) => {
      const entry = a.roomNow()?.get(b.id);
      return entry ? [{ id: b.id, before: entry.value, after, ifSeq: entry.seq }] : [];
    },
  };
}
