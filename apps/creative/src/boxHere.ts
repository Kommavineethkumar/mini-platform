// A room that is open here takes in what the widget's box wrote (box.ts), so an idea typed in the sidebar appears on the board on screen.
import { mini, type CollabRoom } from "@mini/sdk";
import { BOX_KEY, follow, readNote } from "./box";

/** Watches for the box while `name` is open. Answers what stops it. */
export function followBox<T>(name: string, room: () => CollabRoom<T, unknown> | null): () => void {
  try {
    return mini.on("storage.changed", (e: unknown) => {
      if ((e as { key?: unknown } | null)?.key !== BOX_KEY) return;
      const r = room();
      if (r?.scope.kind !== "personal") return;
      void Promise.resolve().then(() => mini.kv.get(BOX_KEY)).then((note) => { if (room() === r) return follow(readNote(note, Date.now()), name, r); }).catch(() => { /* it is on the board the next time it opens */ });
    }) ?? (() => {});
  } catch { return () => {}; } // no host yet, or an older one
}
