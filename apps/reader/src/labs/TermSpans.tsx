// A run of the reading view's text with the first use of each defined term on the page marked: a quiet dotted underline that
// can be focused, pressed or pointed at for its definition (TermLayer.tsx).
import type { ComponentChildren, JSX } from "preact";
import type { Span } from "../reading/model";
import { lineOf, useKnown } from "../learn/known";
import type { TermUse } from "./terms";

export function TermSpans({ spans, uses }: { spans: readonly Span[]; uses: readonly TermUse[] }): JSX.Element {
  const started = new Set<TermUse>(), known = useKnown();
  let pos = 0;
  return <>{spans.map((s, i) => {
    const start = pos, end = pos + s.t.length;
    pos = end;
    const parts: ComponentChildren[] = [];
    let cursor = start;
    for (const u of uses) {
      const from = Math.max(u.start, cursor), to = Math.min(u.end, end);
      if (to <= from) continue;
      if (from > cursor) parts.push(s.t.slice(cursor - start, from - start));
      const text = s.t.slice(from - start, to - start), line = u.term.reference ? {} : lineOf(known, u.term.key);
      // A term set in two styles is one stop for the keyboard: its first piece.
      if (started.has(u)) parts.push(<span class="term" data-term={u.term.key} {...line}>{text}</span>);
      else {
        started.add(u);
        parts.push(
          // biome-ignore lint/a11y/useSemanticElements: a real button inside running text breaks its lines and takes it out of a selection
          <span class="term" data-term={u.term.key} {...line} role="button" tabIndex={0} aria-haspopup="dialog">{text}</span>);
      }
      cursor = to;
    }
    if (cursor < end) parts.push(s.t.slice(cursor - start));
    let node: ComponentChildren = parts;
    if (s.i) node = <i>{node}</i>;
    if (s.b) node = <b>{node}</b>;
    return <span key={i} class="term-run">{node}</span>;
  })}</>;
}
