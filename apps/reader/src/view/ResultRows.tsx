// The matches Find lists in the side panel, a page's under its number: the words looked for stand out in each line, and the
// match Find is at is marked and kept in sight as the arrows step through them.
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { FindOptions } from "./find";
import { resultWords, type ResultWords } from "./resultRow";

/** Words with the marks in them, as text nodes only: the words are the PDF's. */
function Marked({ text, marks }: ResultWords) {
  let at = 0;
  return <>{marks.map(([a, b]) => { const before = text.slice(at, a); at = b; return <>{before}<mark>{text.slice(a, b)}</mark></>; })}{text.slice(at)}</>;
}

export function ResultRows<H extends { label: string; snippet: string }>({ hits, query, opts, current, tabIndex, onHit }: {
  hits: H[]; query: string; opts: FindOptions; /** The match Find is at, by its place in `hits`; -1 for none. */ current: number; tabIndex: (i: number) => 0 | -1; onHit: (h: H) => void;
}) {
  const lines = useMemo(() => hits.map((h) => resultWords(h.snippet, query, opts)), [hits, query, opts]);
  const now = useRef<HTMLButtonElement>(null);
  useEffect(() => { now.current?.scrollIntoView?.({ block: "nearest" }); }, [current, query]);
  return <>{hits.map((h, i) => (
    <li key={i}>
      <button type="button" ref={i === current ? now : undefined} tabIndex={tabIndex(i)} class={i === current ? "cur" : ""} aria-current={i === current ? "true" : undefined} onClick={() => onHit(h)}>
        <span class={hits[i - 1]?.label === h.label ? "pg sr" : "pg"}>p. {h.label}</span><span class="sn" dir="auto">{lines[i] && <Marked {...lines[i]} />}</span>
      </button>
    </li>
  ))}</>;
}
