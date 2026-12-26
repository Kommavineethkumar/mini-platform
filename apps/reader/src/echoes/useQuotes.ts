// Where your notes quote this PDF (Labs: `labsEchoes`): asking Notes, and finding the quoted words again. Notes is asked once when
// a PDF of the workspace opens and once each time the Reader comes back into sight, with the PDF's path and nothing else. What it
// answers stays in this view's memory: it is never stored, and no action of the Reader gives it to anyone.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import { read, useActionsHere } from "../neighbours/client";
import { seekPassage, type Placed } from "../passageSeek";
import type { DocState, ReaderSession } from "../session";
import { marksOf, NOTES_ABOUT, readEchoes, type Echo, type Mark } from "./model";

/** Coming back is heard more than once: one look is enough. */
const AGAIN_MS = 1000;
/** Passages found are drawn together, not one at a time. */
const DRAW_MS = 30;
const WANTED = [NOTES_ABOUT] as const;
const NONE: readonly Echo[] = [], NOWHERE: ReadonlyMap<string, Placed | null> = new Map();

const contextNow = (): Context | undefined => { try { return mini.context; } catch { return undefined; } };
const placeWords = (c: Context | undefined): string => JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);

export function useQuotes(session: ReaderSession, s: DocState): readonly Mark[] {
  const here = useActionsHere(true, WANTED).has(NOTES_ABOUT), { generation } = s;
  // A PDF picked from the computer and a revision under review have no path, so there is nothing to ask about.
  const path = s.status === "ready" ? s.path : "", place = placeWords(contextNow());
  const key = here && path ? JSON.stringify([place, path]) : null;

  const [seen, setSeen] = useState(0);
  const looked = useRef(0);
  useEffect(() => mini.on("visibility", (visible) => {
    if (!visible || Date.now() - looked.current < AGAIN_MS) return;
    looked.current = Date.now();
    setSeen((n) => n + 1);
  }), []);

  const [held, setHeld] = useState<{ key: string; echoes: readonly Echo[] } | null>(null);
  useEffect(() => {
    if (!key) { setHeld(null); return; }
    let on = true;
    looked.current = Date.now();
    void read(NOTES_ABOUT, { path }).then((answer) => {
      // No answer, or a late one: what Notes said before about this PDF still stands. One for another place never does.
      if (!on || answer === null || placeWords(contextNow()) !== place) return;
      const echoes = readEchoes(answer), same = JSON.stringify(echoes);
      setHeld((was) => (was?.key === key && JSON.stringify(was.echoes) === same ? was : { key, echoes }));
    });
    return () => { on = false; };
  }, [key, generation, seen]);
  const echoes = held !== null && held.key === key ? held.echoes : NONE;

  const [found, setFound] = useState<{ generation: number; map: ReadonlyMap<string, Placed | null> }>({ generation, map: NOWHERE });
  /** By page and words, so a second look at Notes does not look through the PDF again. */
  const known = useRef({ generation, map: new Map<string, Placed | null>() });
  useEffect(() => {
    if (!echoes.length) return;
    let on = true, timer: ReturnType<typeof setTimeout> | undefined;
    if (known.current.generation !== generation) known.current = { generation, map: new Map() };
    const { map } = known.current, at = new Map<string, Placed | null>();
    const live = () => on && session.state.generation === generation && session.state.status === "ready";
    const draw = () => { timer ??= setTimeout(() => { timer = undefined; if (live()) setFound({ generation, map: new Map(at) }); }, DRAW_MS); };
    void (async () => {
      for (const e of echoes) {
        if (!e.quote) continue;
        const id = JSON.stringify([e.page, e.quote]);
        let to = map.get(id);
        if (to === undefined) {
          const sought = await seekPassage({
            pages: () => session.state.pages, items: (p) => session.itemsOf(p), done: () => !!session.state.model || session.state.textless, live,
            changed: () => new Promise<void>((done) => { const off = session.subscribe(() => { off(); done(); }); }),
          }, e.quote, Math.min(e.page ?? 1, session.state.pages));
          if (sought === "stopped" || !live()) return;
          to = typeof sought === "string" ? null : sought;
          map.set(id, to);
        }
        at.set(e.key, to);
        draw();
      }
    })();
    return () => { on = false; clearTimeout(timer); };
  }, [echoes, generation, session]);

  const at = found.generation === generation ? found.map : NOWHERE;
  return useMemo(() => marksOf(echoes, at, s.pages), [echoes, at, s.pages]);
}
