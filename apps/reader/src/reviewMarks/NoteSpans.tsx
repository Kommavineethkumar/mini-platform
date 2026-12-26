// Passages marked in a run of text of the reading view: those with review comments (Labs, `labsReviewMarks`), underlined, and
// those teammates highlighted (Labs, `labsTeamMarks`; team/ReadingMarks.tsx), washed in their colour.
import { Fragment, type ComponentChildren, type JSX } from "preact";
import type { Span } from "../reading/model";
import { rangeIn, type NoteMark } from "./marks";

export interface Passage<T> { start: number; end: number; of: T }
export interface NoteRange { start: number; end: number; current: boolean; resolved?: boolean }

/** Where the passages are in this run, in order. One that starts inside another keeps only the rest of itself. */
export function passagesIn<T extends { quote: string | null }>(spans: readonly Span[], marks: readonly T[]): Passage<T>[] {
  const text = spans.map((s) => s.t).join("");
  const found = marks.flatMap((of) => {
    const at = of.quote === null ? null : rangeIn(text, of.quote);
    return at ? [{ start: at[0], end: at[1], of }] : [];
  }).sort((a, b) => a.start - b.start || a.end - b.end);
  let free = 0;
  const out: Passage<T>[] = [];
  for (const r of found) { const start = Math.max(r.start, free); if (r.end > start) { out.push({ ...r, start }); free = r.end; } }
  return out;
}

export const noteRanges = (spans: readonly Span[], marks: readonly NoteMark[], current: string | null): NoteRange[] =>
  passagesIn(spans, marks).map(({ start, end, of }) => ({ start, end, current: of.key === current, ...(of.resolved ? { resolved: true } : {}) }));

/** The run with each passage drawn by `draw`, whatever styled spans it crosses. */
export function PassageSpans<R extends { start: number; end: number }>({ spans, ranges, draw }: { spans: readonly Span[]; ranges: readonly R[]; draw(range: R, words: string): JSX.Element }): JSX.Element {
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
      parts.push(draw(r, s.t.slice(from - start, to - start)));
      cursor = to;
    }
    if (cursor < end) parts.push(s.t.slice(cursor - start));
    let node: ComponentChildren = parts;
    if (s.i) node = <i>{node}</i>;
    if (s.b) node = <b>{node}</b>;
    return <Fragment key={i}>{node}</Fragment>;
  })}</>;
}

const noteWords = (r: NoteRange, words: string) => <span class="note-words" data-current={r.current ? "" : undefined} data-resolved={r.resolved ? "" : undefined}>{words}</span>;
export const NoteSpans = ({ spans, ranges }: { spans: readonly Span[]; ranges: readonly NoteRange[] }): JSX.Element =>
  <PassageSpans spans={spans} ranges={ranges} draw={noteWords} />;
