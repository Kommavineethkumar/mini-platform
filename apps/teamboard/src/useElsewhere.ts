// The other boards' tasks behind Who has room: read when the view opens, and when the reader comes back to it after a while.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Ctx, Person, Task } from "./core";
import { onBack } from "./onBack";
import type { BoardApi } from "./portal";
import { elsewhereOf, readElsewhere } from "./roomElsewhere";
import type { Elsewhere } from "./roomElsewhere";

/** It is a big answer for a small line: coming back sooner than this does not ask again. */
const FRESH_MS = 60_000;

/** Null until it is known, and when it cannot be. */
export function useElsewhere(api: Pick<BoardApi, "orgTasks">, ctx: Ctx, people: readonly Person[], here: readonly Task[]): Elsewhere | null {
  const [read, setRead] = useState<Awaited<ReturnType<typeof readElsewhere>>>(null);
  const ids = people.map((p) => p.id).sort().join("\n");
  useEffect(() => {
    let live = true, at = 0, turn = 0;
    const ask = () => {
      if (at && Date.now() - at < FRESH_MS) return;
      at = Date.now();
      const mine = ++turn;
      // What was read before stays when a later try fails.
      void readElsewhere(api, ids.split("\n").filter(Boolean).map((id) => ({ id })), () => live).then((got) => { if (live && mine === turn && got) setRead(got); });
    };
    setRead(null);
    ask();
    const off = onBack(ask);
    return () => { live = false; off(); };
  }, [api, ids]);
  return useMemo(() => (read ? elsewhereOf(read, people, here, ctx) : null), [read, people, here, ctx.workspace, ctx.project]);
}
