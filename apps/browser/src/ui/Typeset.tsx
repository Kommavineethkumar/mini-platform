// Typeset Reader (Labs, Browser setting `labsTypeset`): Reader sets the article as a typeset page. One rhythm (the body's line
// height) for the whole page, a modular type scale, a measure of about 66 characters, justified and hyphenated text when the
// page says its language, a drop cap, the article's footnotes and sidenotes beside the passage that references them, its
// figures kept, and your margin notes (the thought beside a highlight) next to their passage; hover or focus one and the passage
// it speaks about lights up. In a narrow pane the margin folds away and every note sits under its paragraph, like a footnote.
// The tab's zoom (Cmd + and Cmd −) scales the whole page, rhythm, measure and margin together; the margin opens only while the
// text keeps a comfortable measure beside it at that size. With Pinch to shorten on, the article shortens as the plain Reader's does.
// Pages (Reader settings › Layout › Pages, remembered on this device): the article is laid out in CSS columns, one column a page,
// one page in a narrow pane and a two-page book spread in a wide one, with "Page 3 of 11", the arrows, a jump box and the keys
// (arrows, Page Up and Down, Space, Home and End). A resize, a zoom or the length switch keeps the reader on the same text, not
// the same page number; find in page lands on the match's page; with reduced motion the pages turn without moving.
//
// Everything here is drawn from the article Reader already read on this device. Highlights and margin notes are kept in the
// Browser's own storage (highlights.ts), never from a private tab, and nothing is sent anywhere.
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Condensed, IconButton, ZoomControl, ZoomRegion, reducedMotion } from "@mini/kit";
import type { ZoomLevel } from "@mini/types";
import type { Article, ArticleNote, Block } from "../core/reader";
import { anchorAll, articleTerms, echoesFor, highlightsFor, marksByBlock, runsOf, type HighlightColor } from "../core/highlights";
import { canJustify, dropCapBlock, marginFits, marginNotesByBlock, notesByBlock, piecesOf, refLabel, scaleVars, wideFigure, zoomedScale, type MarginNote } from "../core/typeset";
import { anchorAt, findMatches, jumpPage, keyTurn, nextMatch, pageAtX, pageCount, pageGeom, pageLabel, pageOfAnchor, viewStart, type Anchor, type Fragment as PageFragment, type Match, type PageGeom } from "../core/typesetPages";
import { readerFinder, type FindResult } from "../typesetFind";
import { highlightStore, highlightsLoaded, jumpFor, loadHighlights, pendingJump, setHighlightNote, type HighlightPage } from "../highlights";
import { quietToast } from "../live";
import { mini } from "../mini";
import { HighlightBar, HighlightRail, Thought, jumpTo, useHighlightBar, type RailTab } from "./Highlights";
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
  /** The tab in front, for what Kin knows about the page on the rail (Highlights.tsx `RailProps.tab`). */
  tab?: RailTab;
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

/** The size of `ref`'s element (0 by 0 until it is measured): the pane the pages are laid out in. */
function useSize(ref: { current: HTMLElement | null }): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = (width: number, height: number) => setSize((o) => (o.width === width && o.height === height ? o : { width, height }));
    set(el.clientWidth, el.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => { const r = entries[entries.length - 1]?.contentRect; if (r) set(r.width || 0, r.height || 0); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return size;
}

/** Where each block landed: one piece per column box it fills (a paragraph broken across two pages is two pieces). */
function fragments(inEl: HTMLElement, g: Pick<PageGeom, "pitch">): PageFragment[] {
  const left = inEl.getBoundingClientRect().left;
  const out: PageFragment[] = [];
  for (const el of inEl.querySelectorAll<HTMLElement>("[data-b]")) {
    const block = Number(el.dataset.b);
    if (!Number.isFinite(block)) continue;
    for (const r of Array.from(el.getClientRects?.() ?? [])) if (r.width > 0 || r.height > 0) out.push({ block, page: pageAtX(r.left - left, g), h: r.height });
  }
  return out;
}

/** The page an element (or the start of a range) is on, from its first box; null when it has no box. */
function pageOfBox(inEl: HTMLElement, target: { getClientRects(): ArrayLike<DOMRect> | DOMRectList }, g: Pick<PageGeom, "pitch">): number | null {
  const r = Array.from(target.getClientRects?.() ?? []).find((x) => x.width > 0 || x.height > 0);
  return r ? pageAtX(r.left - inEl.getBoundingClientRect().left, g) : null;
}

/** Walk the drawn text in DOM order, omitting an optional duplicate accessibility copy. */
function* drawnTextNodes(el: HTMLElement, exclude: Element | null = null): Iterable<Text> {
  const walk = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (!exclude?.contains(n)) yield n;
  }
}

/** A DOM range over characters `start` to `end` of the same text used for matching. */
function rangeIn(el: HTMLElement, start: number, end: number, texts: Iterable<Text> = drawnTextNodes(el)): Range | null {
  const r = el.ownerDocument.createRange();
  let pos = 0;
  let began = false;
  for (const n of texts) {
    const len = n.data.length;
    if (!began && start <= pos + len) { r.setStart(n, start - pos); began = true; }
    if (began && end <= pos + len) { r.setEnd(n, end - pos); return r; }
    pos += len;
  }
  return null;
}

/** The current find match, drawn with the CSS Custom Highlight API where the engine has it (the page's own text is untouched). */
const FIND_MARK = "ts-find";
function markFound(range: Range | null) {
  const reg = (globalThis.CSS as { highlights?: Map<string, unknown> } | undefined)?.highlights;
  const Make = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!reg) return;
  if (range && Make) reg.set(FIND_MARK, new Make(range)); else reg.delete(FIND_MARK);
}

/** Keys typed here belong to the control, not the pages: fields, the length switch, menus, the highlight bar and rail. */
const OWN_KEYS = "input,textarea,select,[contenteditable=''],[contenteditable='true'],[role='tablist'],[role='radiogroup'],[role='listbox'],[role='menu'],.hl-bar,.hl-rail";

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
function MineView({ m, onLight, onEdit, onSave, onCancel }: { m: MarginNote; onLight(id: string | null): void; onEdit(id: string): void; onSave(id: string, text: string): Promise<boolean>; onCancel(): void }) {
  const row = useRef<HTMLDivElement>(null);
  const saved = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const cancel = () => {
    restore.current = !!m.note && !!row.current?.contains(document.activeElement);
    onCancel();
  };
  useLayoutEffect(() => {
    if (m.editing || !restore.current) return;
    restore.current = false;
    const active = document.activeElement;
    if (!active?.isConnected || active === document.body) saved.current?.focus({ preventScroll: true });
  }, [m.editing]);
  return (
    <div ref={row} class={`ts-mine hl-${m.color}`} onMouseEnter={() => onLight(m.id)} onMouseLeave={() => onLight(null)}
      onFocusIn={() => onLight(m.id)} onFocusOut={() => onLight(null)}>
      {m.editing
        ? <Thought note={m.note} editing onSave={(t) => onSave(m.id, t)} onCancel={cancel} label={`Your margin note on “${short(m.quote)}”`} save="Save note" />
        : <button ref={saved} type="button" class="ts-mine-text" aria-label={`Your note on “${short(m.quote)}”: ${m.note}. Press to edit.`} onClick={() => onEdit(m.id)}>{m.note}</button>}
    </div>
  );
}

// The article title is the only H1; preserve the source depth of its subsections.
const SECTION_HEADINGS = ["h2", "h2", "h3", "h4", "h5", "h6"] as const;

/** The blocks as rows: consecutive items from the same source list stay together, and a block with notes carries them in an aside beside it. */
function rows(blocks: readonly Block[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  blocks.forEach((b, i) => {
    const last = out[out.length - 1];
    const prev = blocks[i - 1];
    if (last && b.t === "li" && !b.listStart && prev?.t === "li" && prev.ordered === b.ordered && last.to === i - 1) last.to = i;
    else out.push({ from: i, to: i });
  });
  return out;
}

export function TypesetView({ article, prefs, page, gathered, onOpenPage, pageZoom, zoom, tab }: TypesetProps) {
  const scrollEl = useRef<HTMLDivElement>(null);
  const paged = prefs.paged === true;
  const pageEl = useRef<HTMLDivElement>(null);
  const inEl = useRef<HTMLDivElement>(null);
  const marking = !!page;
  useEffect(() => { if (marking) void loadHighlights(); }, [marking]);
  const [edit, paintEditing] = useState<{ id: string; original?: string } | null>(null);
  const activeEdit = useRef<typeof edit>(null);
  const editing = edit?.id ?? null;
  const workspace = mini.context?.workspace;
  const setEditing = (id: string | null) => {
    activeEdit.current = id === null ? null : { id, original: items.find((h) => h.id === id)?.note };
    paintEditing(activeEdit.current);
  };
  useLayoutEffect(() => () => { activeEdit.current = null; }, [article.url, page?.private, workspace]);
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
  const scrollWide = marginFits(useWidth(pageEl), scale);
  // Pages: the pane's size gives the page, one or two side by side, and whether each keeps a margin (core/typesetPages.ts).
  const pane = useSize(scrollEl);
  const geom = paged ? pageGeom(pane.width, pane.height, scale) : null;
  const wide = paged ? false : scrollWide;
  // Pinch to shorten: a new article starts in full; your highlights stay word for word in the short version.
  const [length, setLength] = useState<{ url: string; level: ZoomLevel }>();
  const level = length?.url === article.url ? length.level : "full";
  const revealJump = useRef<{ article: typeof article; id: string; paged: boolean; current: () => boolean }>();
  const revealFlash = useRef<Set<Element>>();
  const setLevel = (next: ZoomLevel) => {
    revealJump.current = undefined;
    setLength({ url: article.url, level: next });
  };
  const revealHighlight = (id: string, current: () => boolean) => {
    if (!rail || !gathered || !page || !zoom || zoom.private || level === "full" ||
        !inEl.current?.querySelector(".zoom-shrunk") ||
        !anchored.some(({ found, highlight }) => found && highlight.id === id)) return false;
    revealJump.current = { article, id, paged, current };
    setLength({ url: article.url, level: "full" });
    return true;
  };
  // Do not let the previous article's selection start a request before this reset.
  useEffect(() => setLength(undefined), [article.url, !!zoom]);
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
    if (!waiting || !loadedNow || pendingJump.peek() !== waiting) return;
    pendingJump.value = null;
    if (!jumpTo(inEl.current, waiting.id)) quietToast("That passage isn't on the page any more.");
  }, [waiting, loadedNow]);

  // A margin note being written for a highlight that has since gone (removed in another view) stops being written.
  useEffect(() => { if (editing && !items.some((h) => h.id === editing)) setEditing(null); }, [items, editing]);

  const scroller = useCallback(() => scrollEl.current, []);
  const [bar, closeBar] = useHighlightBar(scroller, article.blocks, colors, marking);
  const flash = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flash.current) clearTimeout(flash.current); }, []);
  const showNote = (id: string) => {
    revealJump.current = undefined;
    const el = inEl.current?.querySelector<HTMLElement>(`#ts-note-${CSS.escape(id)}`);
    if (geomRef.current && el) goToEl(el); else el?.scrollIntoView?.({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    el?.focus({ preventScroll: true });
    setLitNote(id);
    if (flash.current) clearTimeout(flash.current);
    flash.current = setTimeout(() => setLitNote(null), FLASH_MS);
  };
  const save = async (id: string, text: string) => {
    if (!page || !edit || edit.id !== id || activeEdit.current !== edit || workspace !== mini.context?.workspace) return false;
    const saved = await setHighlightNote(page, id, text, edit.original);
    if (saved && activeEdit.current === edit && workspace === mini.context?.workspace) setEditing(null);
    return saved;
  };

  // ---- Pages. `at` is the first page of the view (even in a spread); `anchor` is the place in the text the reader is at, kept
  // across a resize, a zoom or the length switch so they stay on the same text rather than the same page number.
  const [at, setAt] = useState(0);
  const [count, setCount] = useState(1);
  const [turning, setTurning] = useState(false);
  const anchor = useRef<Anchor | null>(null);
  const geomRef = useRef<PageGeom | null>(geom);
  geomRef.current = geom;
  const countRef = useRef(count);
  countRef.current = count;
  const atRef = useRef(at);
  atRef.current = at;
  // Where the scrolling page was, as a block, so switching to pages (and back) keeps the place.
  const scrollAnchor = useRef(0);
  const perView = geom?.perView ?? 1;
  /** Turn to the view that shows `p`. A turn the reader asked for moves (unless motion is reduced); a relayout never does. */
  const goTo = useCallback((p: number, move = true) => {
    const g = geomRef.current;
    if (!g) return;
    revealJump.current = undefined;
    const next = viewStart(p, g.perView, countRef.current);
    const moved = next !== atRef.current;
    setTurning(move && moved && !reducedMotion());
    setAt(next);
    atRef.current = next;
    const nextAnchor = inEl.current ? anchorAt(fragments(inEl.current, g), next) : null;
    // A no-op page key in Short has no original fragments to replace the Full reading place.
    if (moved || nextAnchor) anchor.current = nextAnchor;
  }, []);
  function goToEl(el: Element, move = true) {
    const g = geomRef.current;
    const box = inEl.current;
    if (!g || !box) return;
    const p = pageOfBox(box, el, g);
    if (p !== null && (p < atRef.current || p >= atRef.current + g.perView)) goTo(p, move);
  }
  // A new article opens on its first page.
  useEffect(() => { anchor.current = null; setAt(0); atRef.current = 0; }, [article.url]);
  // Switching between the scroll and pages keeps the place: pages open at the block the scroll was at, and back again.
  const wasPaged = useRef(paged);
  useLayoutEffect(() => {
    if (wasPaged.current === paged) return;
    wasPaged.current = paged;
    if (paged) { anchor.current = { block: scrollAnchor.current, frac: 0 }; return; }
    const block = anchor.current?.block ?? 0;
    anchor.current = null;
    const el = inEl.current?.querySelector<HTMLElement>(`[data-b="${block}"]`);
    if (block > 0) el?.scrollIntoView?.({ block: "start" });
  }, [paged]);
  // A saved note can reflow its column without changing the number of notes or which blocks own them.
  const noteLayoutKey = useMemo(() => paged ? JSON.stringify(
    [...mine].map(([block, notes]) => [block, notes.map(note => note.editing ? null : note.note)]),
  ) : "", [mine, paged]);
  // Lay the pages out again whenever their size or the text changes, and come back to the same text.
  const layoutKey = geom ? `${geom.pageW}x${geom.height}x${geom.perView}x${geom.margin ? 1 : 0}|${scale.base}|${prefs.font}|${justify ? 1 : 0}|${level}|${editing ?? ""}|${items.length}|${article.blocks.length}` : "";
  const measurePages = useCallback(() => {
    const g = geomRef.current;
    const box = inEl.current;
    if (!g || !box) return;
    const frags = fragments(box, g);
    const n = Math.max(pageCount(box.scrollWidth, g), (frags.at(-1)?.page ?? 0) + 1);
    setCount(n);
    countRef.current = n;
    const p = anchor.current ? pageOfAnchor(frags, anchor.current) : null;
    const next = viewStart(p ?? atRef.current, g.perView, n);
    setTurning(false);
    setAt(next);
    atRef.current = next;
  }, []);
  useLayoutEffect(measurePages, [measurePages, layoutKey, noteLayoutKey]);
  const canShorten = !!zoom?.condenser;
  useLayoutEffect(() => {
    if (!paged || !canShorten || level === "full" || typeof MutationObserver === "undefined") return;
    const box = inEl.current;
    const region = Array.from(box?.children ?? []).find((node) => node.classList.contains("zoom-region"));
    if (!box || !region) return;
    // Short can settle in Condensed after the selected length changes, without resizing the outer viewport.
    const result = () => region.querySelector(".zoom-shrunk .zoom-text");
    let rendered = result();
    let text = rendered?.textContent;
    const observer = new MutationObserver(() => {
      if (inEl.current !== box || !region.isConnected) return;
      const next = result();
      const nextText = next?.textContent;
      if (next === rendered && nextText === text) return;
      rendered = next;
      text = nextText;
      measurePages();
    });
    observer.observe(region, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [article, paged, canShorten, level, measurePages]);
  // Reveal after Full has restored the exact original mark and the Typeset columns have been measured again.
  useLayoutEffect(() => {
    const jump = revealJump.current;
    if (!jump) return;
    if (jump.article !== article || jump.paged !== paged || !rail || !gathered || !page ||
        !zoom || zoom.private || level !== "full" || !jump.current()) {
      revealJump.current = undefined;
      return;
    }
    if (paged && !geomRef.current) return;
    revealJump.current = undefined;
    const box = inEl.current;
    if (paged && box) {
      const marks = [...box.querySelectorAll(`mark[data-hl="${CSS.escape(jump.id)}"]`)];
      if (marks[0]) {
        // Turn now. Do not let the flash observer turn again after newer navigation, or choose another marked fragment.
        revealFlash.current = new Set(marks);
        goToEl(marks[0], false);
      }
    }
    if (!jumpTo(box, jump.id)) quietToast("That passage isn't on the page any more.");
  });
  const onScroll = () => {
    const box = scrollEl.current;
    if (paged || !box || !inEl.current) return;
    const top = box.getBoundingClientRect().top;
    for (const el of inEl.current.querySelectorAll<HTMLElement>("[data-b]")) {
      if (el.getBoundingClientRect().bottom > top) { scrollAnchor.current = Number(el.dataset.b) || 0; return; }
    }
  };
  // The keys: arrows, Page Up and Down, Space and Shift+Space turn the page; Home and End go to the ends.
  const onKey = (e: KeyboardEvent) => {
    if (!geomRef.current || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as Element | null;
    if (t?.closest?.(OWN_KEYS)) return;
    // A focused article code scroller keeps its horizontal arrows, even at an edge of the block.
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && t instanceof HTMLElement &&
        t.matches("pre[tabindex]") && inEl.current?.contains(t) && t.scrollWidth > t.clientWidth) return;
    if ((e.key === " " || e.key === "Spacebar") && t?.closest?.("button,a,summary")) return;
    const next = keyTurn(e.key, e.shiftKey, atRef.current, countRef.current, geomRef.current.perView);
    if (next === null) return;
    e.preventDefault();
    goTo(next);
  };
  // A wheel or a trackpad swipe turns one view at a time (a pinch, with Ctrl, is the length switch's).
  const wheel = useRef({ sum: 0, until: 0 });
  const onWheel = (e: WheelEvent) => {
    const target = e.target as Element | null;
    if (e.ctrlKey || e.defaultPrevented || target?.closest?.(OWN_KEYS)) return;
    if (!paged) { revealJump.current = undefined; return; }
    if (!geomRef.current) return;
    // Compare distances in the same units: some wheel devices report lines or pages, not pixels.
    const unit = e.deltaMode;
    const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    const code = horizontal ? target?.closest?.<HTMLElement>("pre[tabindex]") : null;
    // Leave the code's horizontal gesture alone even at its edge; momentum must not turn the article.
    if (code && inEl.current?.contains(code) && code.scrollWidth > code.clientWidth) return;
    const scale = unit === WheelEvent.DOM_DELTA_LINE ? 40 : unit === WheelEvent.DOM_DELTA_PAGE ? 800 : 1;
    const d = (horizontal ? e.deltaX : e.deltaY) * scale;
    const w = wheel.current;
    const now = Date.now();
    if (now < w.until) { w.sum = 0; return; }
    w.sum += d;
    if (Math.abs(w.sum) < 60) return;
    const next = keyTurn(w.sum > 0 ? "PageDown" : "PageUp", false, atRef.current, countRef.current, geomRef.current.perView);
    w.sum = 0;
    w.until = now + 400;
    if (next !== null && next !== atRef.current) goTo(next);
  };
  // Focus moving onto something on another page (Tab, a note's reference) turns to it.
  const onFocusIn = (e: FocusEvent) => { if (geomRef.current && e.target instanceof Element && inEl.current?.contains(e.target)) goToEl(e.target, false); };
  // A passage that glows (a highlight opened from the rail or another page) is on the page shown.
  useEffect(() => {
    const box = inEl.current;
    if (!paged || !box || typeof MutationObserver === "undefined") return;
    const mo = new MutationObserver((list) => {
      const revealed = revealFlash.current;
      revealFlash.current = undefined;
      for (const m of list) if (m.target instanceof Element && !revealed?.has(m.target) && m.target.classList.contains("hl-flash")) { goToEl(m.target, false); return; }
    });
    mo.observe(box, { subtree: true, attributes: true, attributeFilter: ["class"] });
    return () => { mo.disconnect(); revealFlash.current = undefined; };
  }, [paged]);
  const [typed, setTyped] = useState<string | null>(null);
  const [jumpInvalid, setJumpInvalid] = useState(false);
  const jumpStatus = useId();
  const jumpComposing = useRef(false);
  const editJump = (value: string | null) => { setTyped(value); setJumpInvalid(false); };
  const jump = (value: string) => {
    const p = jumpPage(value, countRef.current, perView);
    if (p === null && value.trim()) {
      setTyped(value);
      setJumpInvalid(true);
      return;
    }
    editJump(null);
    if (p !== null) goTo(p);
  };

  // ---- Find in page (typesetFind.ts): the find bar searches this article while it is shown, and a match lands on its page.
  const found = useRef<{ q: string; i: number; matches: Match[]; blocks?: typeof article.blocks; short?: HTMLElement; shortText?: string }>({ q: "", i: -1, matches: [] });
  const finder = useRef<(text: string, backwards: boolean) => FindResult>(() => ({ found: false, count: 0 }));
  finder.current = (text, backwards) => {
    if (!text) { found.current = { q: "", i: -1, matches: [] }; markFound(null); return { found: false, count: 0 }; }
    revealJump.current = undefined;
    // Condensed can swap the article independently of the selected level (including Show all).
    // A pending or refused shortening still shows the original blocks. A ready result has one drawn copy plus its SR copy.
    const short = inEl.current?.querySelector<HTMLElement>(".zoom-shrunk .zoom-text") ?? undefined;
    const shortNodes = short ? [...drawnTextNodes(short, short.querySelector(".zoom-sr"))] : undefined;
    const shortText = shortNodes?.map(node => node.data).join("");
    const fresh = text !== found.current.q || found.current.blocks !== article.blocks ||
      short !== found.current.short || shortText !== found.current.shortText;
    const matches = fresh ? findMatches(shortText === undefined ? article.blocks : [{ text: shortText }], text) : found.current.matches;
    const from = geomRef.current ? anchor.current?.block ?? 0 : scrollAnchor.current;
    const i = nextMatch(matches.length, fresh ? -1 : found.current.i, backwards, fresh, matches, short ? 0 : from);
    found.current = { q: text, i, matches, blocks: article.blocks, short, shortText };
    const m = matches[i];
    if (!m) { markFound(null); return { found: false, count: 0 }; }
    const el = short ?? inEl.current?.querySelector<HTMLElement>(`[data-b="${m.block}"]`);
    const range = el ? rangeIn(el, m.start, m.end, shortNodes) : null;
    markFound(range);
    if (el) {
      const g = geomRef.current;
      if (g && inEl.current) {
        const p = (range && pageOfBox(inEl.current, range, g)) ?? pageOfBox(inEl.current, el, g);
        if (p !== null && (p < atRef.current || p >= atRef.current + g.perView)) goTo(p);
      } else el.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    }
    return { found: true, count: matches.length, index: i + 1 };
  };
  useEffect(() => {
    const f = (text: string, backwards: boolean) => finder.current(text, backwards);
    readerFinder.value = f;
    return () => { if (readerFinder.peek() === f) readerFinder.value = null; markFound(null); };
  }, []);
  // A new article, or another length, starts a new search.
  useEffect(() => { found.current = { q: "", i: -1, matches: [] }; markFound(null); }, [article.url, article.blocks, level]);

  const content = (b: Block, i: number) => <Content b={b} i={i} marks={marks} notes={noteMap} lit={lit} onRef={showNote} />;
  const one = (b: Block, i: number, indent: boolean): JSX.Element => {
    switch (b.t) {
      case "h": {
        const Heading = SECTION_HEADINGS[b.level - 1] ?? "h2";
        return <Heading data-b={i}>{content(b, i)}</Heading>;
      }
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
  const railButton = gathered && page ? <IconButton icon="note" size={14} label={rail ? "Hide highlights" : "Show highlights"} active={rail} pressed={rail}
    onClick={() => { revealJump.current = undefined; setRail((r) => !r); }} /> : null;
  const lengthSwitch = zoom ? <ZoomControl level={level} onLevel={setLevel} label="Article length" /> : null;
  const px = (n: number) => `${n}px`;
  const pageVars = geom ? { "--ts-page-w": px(geom.pageW), "--ts-page-h": px(geom.height), "--ts-view-w": px(geom.viewW), "--ts-gap": px(geom.gap), "--ts-cols": String(geom.perView), "--ts-shift": px(-at * geom.pitch) } : {};
  const label = pageLabel(at, count, perView);
  const lastAt = viewStart(count - 1, perView, count);
  return (
    <div ref={scrollEl} class={`reader typeset ${prefs.theme} ${prefs.font}${paged ? " paged" : ""}${gathered && rail && page ? " gathered" : ""}`} role="article" aria-label={article.title}
      lang={article.lang} style={{ ...scaleVars(scale), ...pageVars }} tabIndex={paged ? 0 : undefined} onKeyDown={paged ? onKey : undefined}
      onWheel={onWheel} onScroll={paged ? undefined : onScroll}>
      <div ref={pageEl} class={`ts-page${wide ? " ts-wide" : ""}${geom ? ` ts-pages${geom.margin ? " ts-pmargin" : ""}${geom.perView === 2 ? " ts-spread" : ""}` : ""}`}>
        {railButton && !paged && <div class="ts-tools">{railButton}</div>}
        <div class="ts-view">
        <div ref={inEl} class={`ts-in${justify ? " ts-justify" : ""}`} data-turn={geom ? (turning ? "move" : "still") : undefined} onFocusIn={paged ? onFocusIn : undefined}>
          <header class="ts-head">
            <h1 class="ts-title">{article.title}</h1>
            {meta && <div class="ts-meta">{meta}</div>}
          </header>
          {lengthSwitch && !paged && <div class="ts-zoom">{lengthSwitch}</div>}
          {zoom ? (
            <ZoomRegion level={level} onLevel={setLevel} condenser={zoom.condenser} label="Article" target={scroller} announceLevel={false}>
              <Condensed key={article.url} text={plain} kind="article" outcomeLabel="Article" keep={keep} locked={zoom.private} lockedNote="This is a private tab. Shorten it with your model anyway?">{body}</Condensed>
            </ZoomRegion>
          ) : body}
        </div>
        </div>
      </div>
      {paged && <nav class="ts-pager" aria-label="Pages">
        {lengthSwitch && <div class="ts-zoom">{lengthSwitch}</div>}
        <IconButton icon="left" label={perView === 2 ? "Previous pages" : "Previous page"} disabled={!geom || at <= 0} onClick={() => goTo(atRef.current - perView)} />
        <span id={jumpStatus} class="ts-count" role="status" aria-live="polite">{jumpInvalid ? "Enter a whole page number." : geom ? label : "Laying out pages"}</span>
        <IconButton icon="right" label={perView === 2 ? "Next pages" : "Next page"} disabled={!geom || at >= lastAt} onClick={() => goTo(atRef.current + perView)} />
        <input class="inp ts-jump" type="text" inputMode="numeric" aria-label={`Go to page, 1 to ${count}`} placeholder={String(at + 1)} disabled={!geom}
          aria-invalid={jumpInvalid || undefined} aria-describedby={jumpInvalid ? jumpStatus : undefined}
          value={typed ?? ""} onInput={(e) => editJump(e.currentTarget.value)}
          onCompositionStart={() => { jumpComposing.current = true; }}
          onCompositionEnd={(e) => { jumpComposing.current = false; editJump(e.currentTarget.value); }}
          onKeyDown={(e) => {
            const composing = jumpComposing.current || e.isComposing || e.keyCode === 229;
            if (e.key === "Escape") {
              // Cancel the input method or this draft before Escape can close Find. A fresh Escape on an empty field passes on.
              if (!composing && !e.currentTarget.value && !e.repeat) return;
              e.stopPropagation();
              if (!composing) {
                e.preventDefault();
                if (!e.repeat) editJump(null);
              }
              return;
            }
            if (!composing && e.key === "Enter") { e.preventDefault(); jump(e.currentTarget.value); }
          }} onBlur={() => { jumpComposing.current = false; editJump(null); }} />
        {railButton}
      </nav>}
      {gathered && rail && page && <HighlightRail page={{ ...page, title: page.title || article.title }} articleRoot={() => inEl.current} articleText={article.text} echoes={echoes} onOpen={onOpenPage} tab={tab}
        onRevealHighlight={revealHighlight}
        items={anchored.map(({ highlight, parts, found }) => ({ id: highlight.id, color: highlight.color, parts: found ? parts : highlight.parts, found, ...(highlight.note ? { note: highlight.note } : {}) }))} />}
      {page && bar && <HighlightBar target={bar} page={page} onDone={closeBar} onNote={setEditing} />}
    </div>
  );
}
