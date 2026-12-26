// Make a table from these files (Labs): the file beside its row, at the place a cell was read from, with those words marked. Pressing other
// words on the page puts them into the cell's field.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { IconButton, Spinner, reducedMotion } from "@mini/kit";
import { explain } from "../api";
import { placeOf, type Cell, type Line, type Paper, type Place } from "./paper";
import { openSource, type Source } from "./read";
import type { Item } from "./sources";

export interface Picked { text: string; at: Place; line: string }
type Open = { item: Item; source?: Source; failed?: string };

const pct = (n: number) => `${Math.round(n * 1e4) / 100}%`;
const boxOf = ([x, y, w, h]: readonly [number, number, number, number], pad = 0) => ({ left: pct(x - pad), top: pct(y - pad * 0.5), width: pct(w + pad * 2), height: pct(h + pad) });

export function SourcePanel({ item, at, onPick, paper, children }: { item: Item; at?: Place; onPick?: (picked: Picked) => void; /** Its words, once they are read: typed ones are looked up in them. */ paper?: RefObject<Paper>; children?: ComponentChildren }) {
  const [open, setOpen] = useState<Open>({ item }), [page, setPage] = useState(0), box = useRef<HTMLElement>(null);
  useEffect(() => {
    let live = true, mine: Source | undefined;
    setOpen({ item });
    openSource(item).then((source) => { if (live) { mine = source; setOpen({ item, source }); } else source.close(); }, (e) => { if (live) setOpen({ item, failed: explain(e) }); });
    return () => { live = false; mine?.close(); };
  }, [item]);
  const wanted = at && "page" in at ? at.page : 0;
  useEffect(() => { setPage(wanted); }, [item, at]);
  const here = open.item === item ? open : { item }, source = here.source;
  if (paper) paper.current = source && source.kind !== "picture" ? source.paper : null;

  // The mark comes into sight, a third of the way down, once it is there to be seen.
  const show = () => {
    const el = box.current, mark = el?.querySelector<HTMLElement>("[data-here]");
    if (!el) return;
    if (!mark) { el.scrollTop = 0; return; }
    const a = el.getBoundingClientRect(), b = mark.getBoundingClientRect(), top = el.scrollTop + b.top - a.top - el.clientHeight / 3;
    if (b.top < a.top + 12 || b.bottom > a.bottom - 12) el.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? "auto" : "smooth" });
  };
  useLayoutEffect(show, [at, page, source]);

  return <>
    <section ref={box} class={`ft-source${source?.kind === "text" ? " text" : ""}`} aria-label={`${item.name}, as it is`} /* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolled region has to be reachable with the keyboard */ tabIndex={0}>
      {here.failed ? <p class="ft-blank" role="alert">{here.failed}</p> : !source ? <p class="ft-blank" role="status"><Spinner size={14} label="" />Opening…</p>
        : source.kind === "picture" ? <img class="ft-photo" src={source.url} alt={item.name} />
        : source.kind === "text" ? <TextSource source={source} at={at} onPick={onPick} />
        : <PageSource source={source} page={page} at={at} onPick={onPick} onDrawn={show} />}
    </section>
    {source?.kind === "pages" && source.count > 1 && <div class="ft-pages"><IconButton icon="left" label="Page before" disabled={page < 1} onClick={() => setPage(page - 1)} /><span class="num">Page {page + 1} of {source.count}</span><IconButton icon="right" label="Next page" disabled={page >= source.count - 1} onClick={() => setPage(page + 1)} /></div>}
    {children}
  </>;
}

/** The words of a page that can be pressed, each with its box. */
function wordsOn(paper: Paper, page: number) {
  return paper.lines.filter((l) => l.page === page).flatMap((line) => line.cells.flatMap((cell) => {
    const place = placeOf(paper, line, cell, 0, cell.text.length);
    return "box" in place ? [{ line, cell, place }] : [];
  }));
}
/** The word under the pointer, or the whole cell when it is short. */
function pickFrom(paper: Paper, line: Line, cell: Cell, share: number): Picked {
  const text = cell.text;
  if (text.length <= 48) return { text, at: placeOf(paper, line, cell, 0, text.length), line: line.text };
  const near = Math.round(share * text.length), from = Math.max(0, text.lastIndexOf(" ", near) + 1), end = text.indexOf(" ", near), to = end < 0 ? text.length : end;
  return { text: text.slice(from, to), at: placeOf(paper, line, cell, from, to), line: line.text };
}

function PageSource({ source, page, at, onPick, onDrawn }: { source: Source & { kind: "pages" }; page: number; at?: Place; onPick?: (picked: Picked) => void; onDrawn: () => void }) {
  const [drawn, setDrawn] = useState<{ page: number; url: string; ratio: number }>(), [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    source.draw(page, Math.min(1600, 720 * Math.min(2, Math.max(1.5, devicePixelRatio || 1)))).then((d) => { if (live) setDrawn({ page, ...d }); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [source, page]);
  const words = useMemo(() => wordsOn(source.paper, page), [source, page]), mark = at && "page" in at && at.page === page ? at.box : undefined;
  if (failed) return <p class="ft-blank">This page could not be drawn.</p>;
  if (drawn?.page !== page) return <p class="ft-blank" role="status"><Spinner size={14} label="" />Drawing the page…</p>;
  return <div class="ft-page" style={{ aspectRatio: String(drawn.ratio) }}>
    <img src={drawn.url} alt={`Page ${page + 1}`} onLoad={onDrawn} />
    {/* The page is a picture, so its words are here for a screen reader. */}
    <div class="sr-only">{source.paper.lines.filter((l) => l.page === page).map((l, i) => <p key={i}>{l.text}</p>)}</div>
    {/* Pressing words is a shortcut for the pointer; typed into the field beside it, they are found here too. */}
    {onPick && words.map(({ line, cell, place }, i) => /* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a shortcut for the pointer, the field beside takes the same */ <span key={i} class="ft-word" style={boxOf(place.box, 0.003)} title="Use these words" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onPick(pickFrom(source.paper, line, cell, (e.clientX - r.left) / Math.max(1, r.width))); }} />)}
    {mark && <mark class="ft-mark" data-here="" style={boxOf(mark, 0.006)}><span class="sr-only">Read from here</span></mark>}
  </div>;
}

/** Which letter of its line was pressed. */
function letterAt(e: MouseEvent): number {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }, range = doc.caretRangeFromPoint?.(e.clientX, e.clientY), row = e.currentTarget as HTMLElement;
  if (!range || !row.contains(range.startContainer)) return 0;
  const before = document.createRange();
  before.selectNodeContents(row);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString().length;
}
/** Lines of a long text drawn around the mark. */
const AROUND = 400;
function TextSource({ source, at, onPick }: { source: Source & { kind: "text" }; at?: Place; onPick?: (picked: Picked) => void }) {
  const mark = at && "line" in at ? at : undefined, from = Math.max(0, (mark?.line ?? 0) - AROUND), lines = source.lines.slice(from, from + AROUND * 2);
  const byLine = useMemo(() => new Map(source.paper.lines.map((l) => [l.n, l])), [source]);
  return <div class="ft-lines">
    {source.office && <p class="ft-note">Only the words of this file, without its layout.</p>}
    {lines.map((text, i) => {
      const n = from + i, line = byLine.get(n), here = mark?.line === n;
      const press = onPick && line ? (e: MouseEvent) => {
        const col = letterAt(e), cell = line.cells.find((c) => { const x = c.runs[0]?.x ?? 0; return col >= x - 1 && col <= x + c.text.length + 1; }) ?? line.cells[0];
        if (cell) onPick(pickFrom(source.paper, line, cell, (col - (cell.runs[0]?.x ?? 0)) / Math.max(1, cell.text.length)));
      } : undefined;
      // biome-ignore lint/a11y/useKeyWithClickEvents: a shortcut for the pointer, the field beside takes the same
      return <p key={n} class={press ? "press" : undefined} title={press ? "Use these words" : undefined} onClick={press}>{here && mark ? <>{text.slice(0, mark.from)}<mark data-here="">{text.slice(mark.from, mark.to)}</mark>{text.slice(mark.to)}</> : text || " "}</p>;
    })}
  </div>;
}
