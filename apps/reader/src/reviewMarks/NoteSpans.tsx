// Review notes on the page (Labs), in the reading view: a run of text with the passages that have comments underlined.
import { Fragment, type ComponentChildren, type JSX } from "preact";
import type { Span } from "../reading/model";
import { rangeIn, type NoteMark } from "./marks";

export interface NoteRange { start: number; end: number; current: boolean }

/** Where the marks' passages are in this run, in order. A passage that starts inside another one keeps only the rest of itself. */
export function noteRanges(spans: readonly Span[], marks: readonly NoteMark[], current: string | null): NoteRange[] {
  const text = spans.map((s) => s.t).join("");
  const found = marks.flatMap((m) => {
    const at = m.quote === null ? null : rangeIn(text, m.quote);
    return at ? [{ start: at[0], end: at[1], current: m.key === current }] : [];
  }).sort((a, b) => a.start - b.start || a.end - b.end);
  let free = 0;
  const out: NoteRange[] = [];
  for (const r of found) { const start = Math.max(r.start, free); if (r.end > start) { out.push({ ...r, start }); free = r.end; } }
  return out;
}

export function NoteSpans({ spans, ranges }: { spans: readonly Span[]; ranges: readonly NoteRange[] }): JSX.Element {
  let pos = 0;
  return <>{spans.map((s, i) => {
    const start = pos, end = pos + s.t.length;
    pos = end;
    const parts: ComponentChildren[] = [];
    let cursor = start;
    for (const r of ranges) {
      const from = Math.max(r.start, cursor), to = Math.min(r.end, end);
      if (to <= from) continue;
      if (from > cursor) parts.push(s.t.slice(cursor - start, from - start));
      parts.push(<span class="note-words" data-current={r.current ? "" : undefined}>{s.t.slice(from - start, to - start)}</span>);
      cursor = to;
    }
    if (cursor < end) parts.push(s.t.slice(cursor - start));
    let node: ComponentChildren = parts;
    if (s.i) node = <i>{node}</i>;
    if (s.b) node = <b>{node}</b>;
    return <Fragment key={i}>{node}</Fragment>;
  })}</>;
}
