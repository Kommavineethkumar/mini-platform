// Links whose task is no longer there are never shown. Old ones are also taken away, a few each time the board opens, once the
// board's own store has said that the task is gone: a board that was only read badly must not cost anyone a link.
import { useEffect, useRef } from "preact/hooks";

/** A link left by a deleted task is looked at again after this long. */
const LEFT_OVER_MS = 86_400_000;
const LEFT_OVER_EACH = 10;
const TIDY_WAIT_MS = 3000;

/** `read` gives the links by task and whether they are still those of the board on screen; null when they are not there. */
export function useTidyWork({ on, read, tasks, isGone, forget }: {
  on: boolean; read: () => { links: Iterable<readonly [string, readonly { at: number }[]]>; same: () => boolean } | null;
  tasks: readonly { id: string }[]; isGone: (task: string) => Promise<boolean>; forget: (task: string) => void;
}): void {
  const now = useRef({ read, tasks, isGone, forget }); now.current = { read, tasks, isGone, forget };
  const tidied = useRef(false);
  useEffect(() => {
    if (!on || tidied.current) return;
    let live = true;
    const timer = setTimeout(() => { void (async () => {
      tidied.current = true;
      const at = now.current.read();
      if (!at) return;
      const there = new Set(now.current.tasks.map((t) => t.id)), old = Date.now() - LEFT_OVER_MS;
      const left = [...at.links].filter(([task, list]) => !there.has(task) && list.every((l) => l.at < old)).slice(0, LEFT_OVER_EACH);
      for (const [task] of left) {
        const gone = await now.current.isGone(task).catch(() => false);
        if (!live || !at.same()) return;
        if (gone) now.current.forget(task);
      }
    })(); }, TIDY_WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [on]);
}
