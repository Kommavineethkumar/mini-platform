// A room that is open here takes in what the widget's box wrote (box.ts), so an idea typed in the sidebar appears on the board on screen.
import { mini, type CollabRoom } from "@mini/sdk";
import { BOX_KEY, follow, readNote, unheard } from "./box";

/** Watches for the box while `name` is open. Answers what stops it. */
export function followBox<T>(name: string, room: () => CollabRoom<T, unknown> | null): () => void {
  const since = Date.now(), heard = new Set<string>();
  try {
    return mini.on("storage.changed", (e: unknown) => {
      if ((e as { key?: unknown } | null)?.key !== BOX_KEY) return;
      const r = room();
      if (r?.scope.kind !== "personal") return;
      void Promise.resolve().then(() => mini.kv.get(BOX_KEY)).then((note) => { if (room() === r) return follow({ writes: unheard(readNote(note, Date.now()), since, heard) }, name, r); }).catch(() => { /* it is on the board the next time it opens */ });
    }) ?? (() => {});
  } catch { return () => {}; } // no host yet, or an older one
}
