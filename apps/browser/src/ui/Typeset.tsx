// Typeset Reader (Labs, Browser setting `labsTypeset`): Reader sets the article as a typeset page. One rhythm (the body's line
// height) for the whole page, a modular type scale, a measure of about 66 characters, justified and hyphenated text when the
// page says its language, a drop cap, the article's footnotes and sidenotes beside the passage that references them, its
// figures kept, and your margin notes (the thought beside a highlight) next to their passage; hover or focus one and the passage
// it speaks about lights up. In a narrow pane the margin folds away and every note sits under its paragraph, like a footnote.
// The tab's zoom (Cmd + and Cmd −) scales the whole page, rhythm, measure and margin together; the margin opens only while the
// text keeps a comfortable measure beside it at that size. With Pinch to shorten on, the article shortens as the plain Reader's does.
//
// Everything here is drawn from the article Reader already read on this device. Highlights and margin notes are kept in the
// Browser's own storage (highlights.ts), never from a private tab, and nothing is sent anywhere.
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Condensed, IconButton, ZoomControl, ZoomRegion } from "@mini/kit";
import type { ZoomLevel } from "@mini/types";
import type { Article, ArticleNote, Block } from "../core/reader";
import { anchorAll, articleTerms, echoesFor, highlightsFor, marksByBlock, runsOf, type HighlightColor } from "../core/highlights";
import { canJustify, dropCapBlock, marginFits, marginNotesByBlock, notesByBlock, piecesOf, refLabel, scaleVars, wideFigure, zoomedScale, type MarginNote } from "../core/typeset";
import { highlightStore, highlightsLoaded, jumpFor, loadHighlights, pendingJump, setHighlightNote, type HighlightPage } from "../highlights";
import { quietToast } from "../live";
import { HighlightBar, HighlightRail, Thought, jumpTo, useHighlightBar } from "./Highlights";
import type { ReaderPrefs, ReaderZoom } from "./Reader";

type Marks = ReturnType<typeof marksByBlock>;
const short = (text: string, n = 60) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const FLASH_MS = 1400;

export interface TypesetProps {
  article: Article & { url: string };
  prefs: ReaderPrefs;
  /** Where highlights and margin notes are kept. Absent on a private tab: the page is still typeset, nothing is marked or kept. */
  page?: HighlightPage;
  /** Gathered highlights is on too: the rail (copy, Notes, All reading, the Agent) opens from the page's top corner. */
  gathered?: boolean;
  onOpenPage?(url: string, id?: string): void;
  /** The tab's zoom (Cmd + and Cmd −, the Zoom row), 1 at 100 percent: the whole page scales with it, notes and margin included. */
  pageZoom?: number;
  /** Pinch to shorten (Labs, `labsZoom`), as the plain Reader has it: the length switch, and a pinch shortens the article. */
  zoom?: ReaderZoom;
}

/** The width of `ref`'s element, kept up to date as the pane resizes (0 until it is measured, or where nothing measures). */
function useWidth(ref: { current: HTMLElement | null }): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => { const w = entries[entries.length - 1]?.contentRect.width; if (typeof w === "number") setWidth(w); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return width;
}

/** One block's content: its text with your highlights drawn as marks, and its note references in place. */
function Content({ b, i, marks, notes, lit, onRef }: { b: Block; i: number; marks: Marks | null; notes: Map<string, ArticleNote>; lit: string | null; onRef(id: string): void }) {
  const runs = runsOf(b.text, marks?.get(i) ?? []);
  const refs = b.t === "code" ? [] : b.refs ?? [];
  return <>{piecesOf(b.text, runs, refs).map((p, k) => {
    if (p.kind === "ref") {
      const n = notes.get(p.note);
      return <button key={k} type="button" class="ts-ref" data-n={n?.label || "†"} aria-label={refLabel(n)} aria-describedby={`ts-note-${p.note}`} onClick={() => onRef(p.note)} />;
    }
    return p.id ? <mark key={k} class={`hl hl-${p.color}${p.id === lit ? " ts-lit" : ""}`} data-hl={p.id}>{p.text}</mark> : p.text;
  })}</>;
}

/** The article's own note, in the margin (or under its paragraph in a narrow pane). */
function NoteView({ n, lit }: { n: ArticleNote; lit: boolean }) {
  return (
    <p id={`ts-note-${n.id}`} class={`ts-note ts-${n.kind}${lit ? " ts-lit" : ""}`} tabIndex={-1}>
      {n.label && <span class="ts-note-n" aria-hidden="true">{n.label}</span>}
      <span class="sr-only">{refLabel(n)}: </span>{n.text}
    </p>
  );
}

/** One of your margin notes. Hover or focus it to light up the passage; press it to edit. */
function MineView({ m, onLight, onEdit, onSave, onCancel }: { m: MarginNote; onLight(id: string | null): void; onEdit(id: string): void; onSave(id: string, text: string): void; onCancel(): void }) {
  return (
    <div class={`ts-mine hl-${m.color}`} onMouseEnter={() => onLight(m.id)} onMouseLeave={() => onLight(null)}
      onFocusIn={() => onLight(m.id)} onFocusOut={() => onLight(null)}>
      {m.editing
        ? <Thought note={m.note} editing onSave={(t) => onSave(m.id, t)} onCancel={onCancel} label={`Your margin note on “${short(m.quote)}”`} save="Save note" />
        : <button type="button" class="ts-mine-text" aria-label={`Your note on “${short(m.quote)}”: ${m.note}. Press to edit.`} onClick={() => onEdit(m.id)}>{m.note}</button>}
    </div>
  );
}

/** The blocks as rows: consecutive list items share one list, and a block with notes carries them in an aside beside it. */
function rows(blocks: readonly Block[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  blocks.forEach((b, i) => {
    const last = out[out.length - 1];
    const prev = blocks[i - 1];
    if (last && b.t === "li" && prev?.t === "li" && prev.ordered === b.ordered && last.to === i - 1) last.to = i;
    else out.push({ from: i, to: i });
  });
  return out;
}

export function TypesetView({ article, prefs, page, gathered, onOpenPage, pageZoom, zoom }: TypesetProps) {
  const scrollEl = useRef<HTMLDivElement>(null);
  const pageEl = useRef<HTMLDivElement>(null);
  const inEl = useRef<HTMLDivElement>(null);
  const marking = !!page;
  useEffect(() => { if (marking) void loadHighlights(); }, [marking]);
  const [editing, setEditing] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [litNote, setLitNote] = useState<string | null>(null);
  const [rail, setRail] = useState(false);
  const store = highlightStore.value;
  const items = useMemo(() => (marking ? highlightsFor(store, article.url) : []), [store, article.url, marking]);
  const anchored = useMemo(() => (marking ? anchorAll(article.blocks, items) : []), [marking, article.blocks, items]);
  const marks = useMemo(() => (marking ? marksByBlock(anchored) : null), [anchored, marking]);
  const colors = useMemo(() => new Map<string, HighlightColor>(items.map((h) => [h.id, h.color])), [items]);
  const mine = useMemo(() => marginNotesByBlock(anchored, editing), [anchored, editing]);
  const placed = useMemo(() => notesByBlock(article.blocks, article.notes), [article.blocks, article.notes]);
  const noteMap = useMemo(() => new Map((article.notes ?? []).map((n) => [n.id, n])), [article.notes]);
  const scale = useMemo(() => zoomedScale(prefs.size, pageZoom), [prefs.size, pageZoom]);
  // The margin opens only when the text keeps a comfortable measure beside it at this size (core/typeset.ts `marginFits`).
  const wide = marginFits(useWidth(pageEl), scale);
  // Pinch to shorten: a new article starts in full; your highlights stay word for word in the short version.
  const [level, setLevel] = useState<ZoomLevel>("full");
  useEffect(() => setLevel("full"), [article.url]);
  // Pinch to shorten switched off: back to the article as written, so turning it on again does not start shortened.
  useEffect(() => { if (!zoom) setLevel("full"); }, [!!zoom]);
  const plain = useMemo(() => (zoom ? article.blocks.map((b) => b.text).join("\n\n") : ""), [article.blocks, !!zoom]);
  const keep = useMemo(() => items.flatMap((h) => h.parts.map((p) => p.text)), [items]);
  const justify = prefs.justify !== false && canJustify(article.lang);
  const drop = useMemo(() => dropCapBlock(article.blocks), [article.blocks]);
  const terms = useMemo(() => (gathered && marking ? articleTerms(article) : null), [gathered, marking, article]);
  const echoes = useMemo(() => (terms ? echoesFor(store, article.url, terms) : []), [store, terms, article.url]);

  // A passage opened from another page's rail (Gathered highlights): scroll to it once the marks are drawn.
  const loadedNow = highlightsLoaded.value;
  const waiting = marking ? jumpFor(article.url) : null;
  useEffect(() => {
    if (!waiting || !loadedNow) return;
    pendingJump.value = null;
    if (!jumpTo(inEl.current, waiting)) quietToast("That passage isn't on the page any more.");
  }, [waiting, loadedNow]);

  // A margin note being written for a highlight that has since gone (removed in another view) stops being written.
  useEffect(() => { if (editing && !items.some((h) => h.id === editing)) setEditing(null); }, [items, editing]);

  const scroller = useCallback(() => scrollEl.current, []);
  const [bar, closeBar] = useHighlightBar(scroller, article.blocks, colors, marking);
  const flash = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flash.current) clearTimeout(flash.current); }, []);
  const showNote = (id: string) => {
    const el = inEl.current?.querySelector<HTMLElement>(`#ts-note-${CSS.escape(id)}`);
    el?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    el?.focus({ preventScroll: true });
    setLitNote(id);
    if (flash.current) clearTimeout(flash.current);
    flash.current = setTimeout(() => setLitNote(null), FLASH_MS);
  };
  const save = (id: string, text: string) => {
    setEditing(null);
    if (page) void setHighlightNote(page, id, text).catch((e) => quietToast((e as Error).message));
  };

  const content = (b: Block, i: number) => <Content b={b} i={i} marks={marks} notes={noteMap} lit={lit} onRef={showNote} />;
  const one = (b: Block, i: number, indent: boolean): JSX.Element => {
    switch (b.t) {
      case "h": return b.level <= 2 ? <h2 data-b={i}>{content(b, i)}</h2> : b.level === 3 ? <h3 data-b={i}>{content(b, i)}</h3> : <h4 data-b={i}>{content(b, i)}</h4>;
      case "quote": return <blockquote data-b={i}>{content(b, i)}</blockquote>;
      case "code": return <pre data-b={i} tabIndex={0} aria-label="Code">{content(b, i)}</pre>;
      case "figure": return (
        <figure class={`ts-fig${wideFigure(b) ? " wide" : ""}`}>
          {b.src
            ? <img src={b.src} alt={b.alt} width={b.w} height={b.h} loading="lazy" decoding="async" draggable={false} />
            : <div class="ts-fig-missing" role="img" aria-label={b.alt || "A picture on the page"}>
                <span aria-hidden="true">{b.alt ? `Picture on the page: ${b.alt}` : "A picture on the page"}</span>
              </div>}
          {b.text && <figcaption data-b={i}>{content(b, i)}</figcaption>}
        </figure>
      );
      case "li": return <li data-b={i}>{content(b, i)}</li>;
      default: return <p data-b={i} class={[i === drop ? "ts-drop" : "", indent ? "ts-indent" : ""].filter(Boolean).join(" ") || undefined}>{content(b, i)}</p>;
    }
  };
  const side = (from: number, to: number): ComponentChildren[] => {
    const out: ComponentChildren[] = [];
    for (let i = from; i <= to; i++) {
      for (const n of placed.get(i) ?? []) out.push(<NoteView key={n.id} n={n} lit={litNote === n.id} />);
      for (const m of mine.get(i) ?? []) out.push(<MineView key={m.id} m={m} onLight={setLit} onEdit={setEditing} onSave={save} onCancel={() => setEditing(null)} />);
    }
    return out;
  };

  const body = rows(article.blocks).map(({ from, to }) => {
    const b = article.blocks[from]!;
    const prev = article.blocks[from - 1];
    const el = b.t === "li"
      ? (() => { const Tag = b.ordered ? "ol" : "ul"; return <Tag>{article.blocks.slice(from, to + 1).map((x, k) => <Fragment key={k}>{one(x, from + k, false)}</Fragment>)}</Tag>; })()
      : one(b, from, b.t === "p" && prev?.t === "p" && from !== drop);
    const notes = side(from, to);
    return notes.length
      ? <div key={from} class={`ts-blk${b.t === "figure" && wideFigure(b) ? " wide" : ""}`}><aside class="ts-side" aria-label="Notes">{notes}</aside>{el}</div>
      : <Fragment key={from}>{el}</Fragment>;
  });

  const meta = [article.byline, article.siteName, `${article.minutes} min read`].filter(Boolean).join(" · ");
  return (
    <div ref={scrollEl} class={`reader typeset ${prefs.theme} ${prefs.font}${gathered && rail && page ? " gathered" : ""}`} role="article" aria-label={article.title}
      lang={article.lang} style={scaleVars(scale)}>
      <div ref={pageEl} class={`ts-page${wide ? " ts-wide" : ""}`}>
        {gathered && page && <div class="ts-tools">
          <IconButton icon="note" size={14} label={rail ? "Hide highlights" : "Show highlights"} active={rail} pressed={rail} onClick={() => setRail((r) => !r)} />
        </div>}
        <div ref={inEl} class={`ts-in${justify ? " ts-justify" : ""}`}>
          <header class="ts-head">
            <h1 class="ts-title">{article.title}</h1>
            {meta && <div class="ts-meta">{meta}</div>}
          </header>
          {zoom && <div class="ts-zoom"><ZoomControl level={level} onLevel={setLevel} label="Article length" /></div>}
          {zoom ? (
            <ZoomRegion level={level} onLevel={setLevel} condenser={zoom.condenser} label="Article" target={scroller}>
              <Condensed key={article.url} text={plain} kind="article" keep={keep} locked={zoom.private} lockedNote="This is a private tab. Shorten it with your model anyway?">{body}</Condensed>
            </ZoomRegion>
          ) : body}
        </div>
      </div>
      {gathered && rail && page && <HighlightRail page={{ ...page, title: page.title || article.title }} articleRoot={() => inEl.current} articleText={article.text} echoes={echoes} onOpen={onOpenPage}
        items={anchored.map(({ highlight, parts, found }) => ({ id: highlight.id, color: highlight.color, parts: found ? parts : highlight.parts, found, ...(highlight.note ? { note: highlight.note } : {}) }))} />}
      {page && bar && <HighlightBar target={bar} page={page} onDone={closeBar} onNote={setEditing} />}
    </div>
  );
}
