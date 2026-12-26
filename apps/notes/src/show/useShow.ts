// Starts what `notes.show.v1` asked for, once the note is open and can be shown that way. One of the others that has the screen
// makes room first.
import { useEffect, useRef } from "preact/hooks";
import type { Shown } from "./model";
import { FRESH_MS } from "./model";

interface Start { start?: (() => void) | undefined }
export interface ShowOptions {
  /** What was asked, a new object each time; null: nothing. */
  asked: Shown | null;
  /** The open note. */
  noteId: string | null;
  calm: Start & { on: boolean; leave: () => void };
  present: Start & { close: () => void };
  aloud: Start;
}

export function useShow({ asked, noteId, calm, present, aloud }: ShowOptions): void {
  const done = useRef<Shown | null>(null), since = useRef<{ asked: Shown; at: number } | null>(null);
  useEffect(() => {
    if (!asked || done.current === asked) return;
    if (since.current?.asked !== asked) since.current = { asked, at: Date.now() };
    // It could not be shown that way for so long (it did not open, two versions to choose from): later it would come as a surprise.
    if (Date.now() - since.current.at > FRESH_MS) { done.current = asked; return; }
    if (noteId !== asked.id) return;
    if (asked.way === "slides") {
      if (calm.on) { calm.leave(); return; }
      if (!present.start) return;
      done.current = asked; present.start();
    } else if (asked.way === "writing") {
      present.close();
      if (calm.on) { done.current = asked; return; }
      if (!calm.start) return;
      done.current = asked; calm.start();
    } else {
      if (!aloud.start) return;
      done.current = asked; aloud.start();
    }
  });
}
