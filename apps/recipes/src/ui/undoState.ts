// Whether a run is being undone somewhere right now (another window, or before Mini closed), read while its "What this run did"
// is on screen (../undoLock.ts). An undo that was cut off is said and can be gone on with, half a minute after its last word.
import { useEffect, useRef, useState } from "preact/hooks";
import { undoState } from "../undoLock";
import { api } from "./api";

const AGAIN_MS = 5_000;
export type UndoState = ReturnType<typeof undoState>;

/** `ask`: something is left to undo, and it is not being undone from here. `onOver`: it ended elsewhere, so what is kept changed. */
export function useUndoState(runId: string, ask: boolean, onOver: () => unknown): UndoState {
  const [state, setState] = useState<UndoState>("none");
  const over = useRef(onOver);
  over.current = onOver;
  useEffect(() => {
    if (!ask) { setState("none"); return; }
    let live = true, was: UndoState = "none", timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const now = undoState(await Promise.resolve().then(() => api.undoLock(runId)).catch(() => null), Date.now());
      if (!live) return;
      setState(now);
      if (was === "going" && now === "none") void over.current();
      was = now;
      if (now === "going") timer = setTimeout(() => void look(), AGAIN_MS);
    };
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [runId, ask]);
  return state;
}

export const UNDO_GOING = "This run is being undone. If Mini closed meanwhile, you can go on here in half a minute.";
export const undoCutOff = (some: boolean): string => `Mini closed before the last undo was done. ${some ? "What it took back is marked here. " : ""}You can go on with the rest.`;
