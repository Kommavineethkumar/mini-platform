// What changed since your last commit (Labs, `labsGitMarks`): two states of one file, drawn as Compare two files draws them, with
// one line that says what differs, the counts, and the way from one place to the next. It opens at the first one.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { EmptyPanel, IconButton } from "@mini/kit";
import { explain } from "../api";
import { TextDiff, usePlaces, type Names } from "../compare/TextDiff";
import type { Compared } from "./versions";
import "./changed.css";

const n = (x: number) => x.toLocaleString("en-US");
export const Counts = ({ added, removed }: { added: number; removed: number }) => <span class="git-counts">
  <span class="add" aria-hidden="true">+{n(added)}</span> <span class="del" aria-hidden="true">−{n(removed)}</span><span class="sr-only">{n(added)} {added === 1 ? "line" : "lines"} added, {n(removed)} removed</span>
</span>;

/**
 * `load` is asked again when `stamp` changes. While `away` only the bar stands there, with `lead` in the same place, so the switch
 * that brings the lines keeps the keyboard. `lineNow`: hears the line of the newer text that the place on screen begins at.
 */
export function DiffPane({ load, stamp, names, label, note, lead, facts, away = false, lineNow }: {
  load: () => Promise<Compared>; stamp: string; names: Names; label: string; note?: ComponentChildren; lead?: ComponentChildren;
  /** Beside `lead` while the lines are away. */
  facts?: ComponentChildren; away?: boolean; lineNow?: (line: number | undefined) => void;
}) {
  const [got, setGot] = useState<{ now: Compared } | { failed: string }>();
  const [tries, setTries] = useState(0);
  const body = useRef<HTMLElement>(null), ask = useRef(load), told = useRef(lineNow);
  ask.current = load;
  told.current = lineNow;
  // What is shown stays while the same file is read again.
  useEffect(() => {
    if (away) return;
    let live = true;
    ask.current().then((now) => { if (live) setGot((had) => had && "now" in had && JSON.stringify(had.now) === JSON.stringify(now) ? had : { now }); }, (e) => { if (live) setGot({ failed: explain(e) }); });
    return () => { live = false; };
  }, [stamp, tries, away]);
  const now = got && "now" in got ? got.now : undefined, rows = now?.rows ?? NONE, places = now?.rows ? now.places : 0;
  const { at, go, reset, views } = usePlaces(body, rows, places);
  const began = useRef(false);
  useEffect(() => { if (away) { began.current = false; setGot(undefined); reset(); } }, [away]);
  useEffect(() => { if (places && !began.current) { began.current = true; go(1); } }, [places]);
  useEffect(() => { told.current?.(at && now?.rows ? lineOf(now.rows, at) : undefined); }, [at, now]);
  useEffect(() => () => told.current?.(undefined), []);
  const key = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.isComposing) return;
    const step = event.key.toLowerCase() === "n" ? 1 : event.key.toLowerCase() === "p" ? -1 : 0;
    if (!step || !places) return;
    event.preventDefault();
    go(step);
  };
  if (away) return <div class="git-diff away"><div class="git-bar">{lead}{facts && <span class="git-line">{facts}</span>}</div></div>;
  return <div class="git-diff">
    <div class="git-bar">
      {lead}
      {now?.rows && <Counts added={now.added} removed={now.removed} />}
      <span class="git-line" role="status">{now?.rows ? now.line : ""}</span>
      {places > 1 && <div class="cmp-steps"><span class="cmp-count" aria-live="polite">{at ? `${at} of ${n(places)}` : ""}</span>
        <IconButton icon="up" label="Previous change" title="Previous change (P)" disabled={at <= 1} onClick={() => go(-1)} /><IconButton icon="down" label="Next change" title="Next change (N)" disabled={at >= places} onClick={() => go(1)} /></div>}
    </div>
    {note && <p class="git-note">{note}</p>}
    {!got ? <EmptyPanel fill kind="loading" title="Reading what changed" />
      : "failed" in got ? <EmptyPanel fill kind="error" title="What changed could not be read" body={got.failed} action={{ label: "Try again", icon: "refresh", onClick: () => { setGot(undefined); setTries((x) => x + 1); } }} />
      : !got.now.rows ? <EmptyPanel fill icon="info" title={got.now.title} body={got.now.note} />
      : <section ref={body} class="cmp-body" aria-label={label} onKeyDown={key} /* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolled region has to be reachable with the keyboard */ tabIndex={0}><TextDiff rows={got.now.rows} names={names} {...views} /></section>}
  </div>;
}
const NONE: NonNullable<Compared["rows"]> = [];

/** The line of the newer text where difference `place` begins; where lines only went, the one they stood before. */
export function lineOf(rows: NonNullable<Compared["rows"]>, place: number): number {
  let seen = 0, line = 1, before = true;
  for (const row of rows) {
    if (row.kind !== "same" && before && ++seen === place) return "b" in row ? row.b : line;
    before = row.kind === "same";
    if ("b" in row) line = row.b + 1;
  }
  return line;
}
