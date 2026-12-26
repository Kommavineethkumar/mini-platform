// Labs: Sessions by what they are doing. The lines that hold what was typed, in what every session printed, under the name each
// session has everywhere. Newest first in each; a session that takes long is added below, so nothing moves under the pointer.
import { Icon, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SessionView } from "../sessions";
import { phrase, type Going, type Hit, type Hits } from "./find";
import { nameOf, underLine } from "./model";
import { Mark, Nth } from "./parts";

/** Lines shown of a session before its "more", and how short a word may be. */
const FEW = 4, SHORTEST = 2;
const WAIT_MS = 180, FIRST_MS = 250;

export interface Results { found: readonly { id: string; hits: Hits }[]; busy: boolean; /** What was looked for. */ words: string }
const NOTHING: Results = { found: [], busy: false, words: "" };

/** Reads the sessions one after another, the ones whose terminal is here first. A new word stops the old search. */
export function useResults(on: boolean, query: string, ids: () => readonly string[], find: (id: string, words: string, going: Going) => Promise<Hits>): Results {
  const [r, setR] = useState<Results>(NOTHING);
  const words = on ? phrase(query) : "", first = useRef(true), ask = useRef({ ids, find });
  ask.current = { ids, find };
  useEffect(() => {
    if (words.length < SHORTEST) { setR(NOTHING); first.current = true; return; }
    const going: Going = { stopped: false, ends: [] };
    setR((was) => ({ ...was, busy: true }));
    let soon: ReturnType<typeof setTimeout> | undefined;
    const t = setTimeout(() => {
      let found: { id: string; hits: Hits }[] = [], told = false;
      const list = ask.current.ids(), left = new Set(list), from = Date.now();
      const tell = () => {
        if (going.stopped) return;
        // What comes in the first moments is told at once and in the order of the grid; what comes later goes below.
        if (!told) found.sort((a, b) => list.indexOf(a.id) - list.indexOf(b.id));
        told = true;
        setR({ found, busy: left.size > 0, words });
      };
      soon = setTimeout(() => { if (found.length && !told) tell(); }, FIRST_MS);
      const done = (id: string, hits: Hits | null) => {
        if (going.stopped) return;
        left.delete(id);
        if (hits?.hits.length) found = [...found, { id, hits }];
        // The old lines stay until there are new ones, or it is known that there are none.
        if (!left.size || (found.length && Date.now() - from >= FIRST_MS)) tell();
      };
      if (!list.length) setR({ ...NOTHING, words });
      for (const id of list) void ask.current.find(id, words, going).then((h) => done(id, h), () => done(id, null));
    }, first.current ? 0 : WAIT_MS);
    first.current = false;
    return () => { going.stopped = true; clearTimeout(t); clearTimeout(soon); for (const end of going.ends) end(); };
  }, [words]);
  return r;
}

/** One thing in the list that Enter acts on: a line, or the lines that are not shown yet. */
export type ResultItem = { key: string; id: string; hit: Hit; hits: Hits } | { key: string; id: string; more: number };
export function resultItems(r: Results, open: ReadonlySet<string>): ResultItem[] {
  return r.found.flatMap(({ id, hits }) => {
    const shown = open.has(id) ? hits.hits : hits.hits.slice(0, FEW), left = hits.hits.length - shown.length;
    return [...shown.map((hit, i): ResultItem => ({ key: `${id}:${i}`, id, hit, hits })), ...(left ? [{ key: `${id}:more`, id, more: left }] : [])];
  });
}

export function ResultList({ r, items, views, on, now, nth, domId, onPick }: { r: Results; items: readonly ResultItem[]; views: readonly SessionView[]; on: string | null; now: number; nth(v: SessionView): number; domId(key: string): string; onPick(i: ResultItem): void }) {
  return (
    <>
      {r.found.map(({ id, hits }) => {
        const v = views.find((x) => x.id === id);
        if (!v) return null;
        return (
          // biome-ignore lint/a11y/useSemanticElements: the lines of one session in a list box
          <div key={id} role="group" aria-label={nameOf(v)} class="wfound">
            <div class="wfound-name" aria-hidden="true">{v.work && <Mark work={v.work} />}<b>{nameOf(v)}<Nth n={nth(v)} /></b><span class="u">{underLine(v, now).join(" · ")}</span><span class="n">{hits.hits.length}{hits.more ? "+" : ""}</span></div>
            {items.filter((i) => i.id === id).map((i) => (
              // biome-ignore lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents: the field keeps the keyboard and names the chosen line (aria-activedescendant)
              <div key={i.key} id={domId(i.key)} role="option" aria-selected={i.key === on} class={`wline${"more" in i ? " more" : ""}`} onClick={() => onPick(i)}>
                {"more" in i ? <><Icon name="down" size={12} />{i.more} earlier {i.more === 1 ? "line" : "lines"}</> : <>{i.hit.shown.before}<mark>{i.hit.shown.words}</mark>{i.hit.shown.rest}</>}
              </div>
            ))}
          </div>
        );
      })}
      {r.busy && <div class="wfound-busy" role="presentation"><Spinner size={14} />Reading what the sessions printed…</div>}
    </>
  );
}
