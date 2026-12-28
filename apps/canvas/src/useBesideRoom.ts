// A room that Canvas keeps beside the open board (`besideBoard`): the marks on frames, who was asked to look, the tasks made from shapes.
import { useEffect, useState } from "preact/hooks";
import type { CollabRoom, MiniCollab } from "@mini/sdk";
import type { CanvasRoom } from "./collab";
import { besideBoard } from "./teamBoards";

/** The room `base` of the open board, while there is one to open. Null until it is there; the board works without it. */
export function useBesideRoom<T>(collab: MiniCollab | undefined, canvas: CanvasRoom | null, base: string, validate: (id: string, value: unknown) => string | null): CollabRoom<T, never> | null {
  const [state, setState] = useState<{ canvas: CanvasRoom; room: CollabRoom<T, never> } | null>(null);
  useEffect(() => {
    if (!collab || !canvas) return;
    let live = true, opened: CollabRoom<T, never> | null = null;
    collab.room<T, never>(besideBoard(base, canvas.name), { validate, presenceMs: 0, notifySetConfirmation: true }).then((r) => {
      if (live && r.scope.key === canvas.scope.key) { opened = r; setState({ canvas, room: r }); } else r.close();
    }, () => { /* the board works without it */ });
    return () => { live = false; opened?.close(); };
  }, [collab, canvas]);
  return state?.canvas === canvas ? state.room : null;
}
