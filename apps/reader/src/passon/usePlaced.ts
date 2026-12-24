// Where kept passages of the open PDF are now, found again by their words (passageSeek.ts) as its text arrives: for the marks of
// what words became (useMarks.ts) and for the dates that are kept (dates/).
import { useEffect, useRef, useState } from "preact/hooks";
import { seekPassage, type Placed } from "../passageSeek";
import type { ReaderSession } from "../session";

/** Passages found are drawn together, not one at a time. */
const DRAW_MS = 30;
const NOWHERE: ReadonlyMap<string, Placed | null> = new Map();

/** By id: null for one that is gone, and nothing yet for one still looked for. */
export function usePlaced(session: ReaderSession, generation: number, marks: readonly { id: string; quote: string; page: number }[]): ReadonlyMap<string, Placed | null> {
  const [found, setFound] = useState<{ generation: number; map: ReadonlyMap<string, Placed | null> }>({ generation, map: NOWHERE });
  const at = found.generation === generation ? found.map : NOWHERE;
  const atNow = useRef({ generation, map: new Map<string, Placed | null>() });
  useEffect(() => {
    if (!marks.length) return;
    let on = true, timer: ReturnType<typeof setTimeout> | undefined;
    if (atNow.current.generation !== generation) atNow.current = { generation, map: new Map() };
    const { map } = atNow.current;
    const live = () => on && session.state.generation === generation && session.state.status === "ready";
    const draw = () => { timer ??= setTimeout(() => { timer = undefined; if (live()) setFound({ generation, map: new Map(map) }); }, DRAW_MS); };
    void (async () => {
      for (const m of marks) {
        if (map.has(m.id)) continue;
        const to = await seekPassage({
          pages: () => session.state.pages, items: (p) => session.itemsOf(p), done: () => !!session.state.model || session.state.textless, live,
          changed: () => new Promise<void>((done) => { const off = session.subscribe(() => { off(); done(); }); }),
        }, m.quote, Math.min(m.page, session.state.pages));
        if (to === "stopped" || !live()) return;
        map.set(m.id, typeof to === "string" ? null : to);
        draw();
      }
      // Also what an earlier run found and had no time to draw.
      if (live()) draw();
    })();
    return () => { on = false; clearTimeout(timer); };
  }, [marks, generation, session]);
  return at;
}
