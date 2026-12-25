// Highlights in the open article: the small control beside chosen words, the marks, and what a press on a mark offers. The marks are
// painted (paint.ts); for the keyboard and a screen reader each one has a button of its own, laid over it and invisible until it has
// the focus. The buttons let the pointer through, so words under them can still be chosen, copied and followed.
import { Icon, IconButton, Kbd, Popover, reducedMotion } from "@mini/kit";
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { anchorOf, lettersOf, locate, wholeWords, type Letters } from "../core/anchor";
import { articleId, HIGHLIGHTS, type Highlight } from "../core/highlights";
import type { Short } from "./article";
import { readText, type PageText } from "./findText";
import { addHighlight, type ArticleOf } from "./highlightActs";
import { HighlightItems, NoteDialog } from "./HighlightMenu";
import { bringIntoSight, drawnAt, inside, light, paint, paints, rectsOf, unpaint, type Box, type Drawn } from "./paint";
import type { State, Store } from "./store";

export interface Jump { id: string; /** Counts up, so that the same highlight can be asked for again. */ n: number }
interface Placed extends Drawn { from: number; to: number }
const NONE: Highlight[] = [];
const covered = () => !!document.querySelector('[role="dialog"], .mini-menu');
const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const CHIP = { w: 176, h: 34 };
/** About the height of Mini's own card for selected words, which goes under them where it fits and over them where it does not. */
const CARD = 340;

/** Where the control goes: on the side of the words that Mini's card leaves free, and always in sight. */
export function chipPlace(first: DOMRect, last: DOMRect, view: DOMRect, windowHeight: number): { x: number; y: number } {
  const over = windowHeight - last.bottom >= CARD && first.top - view.top >= CHIP.h + 12;
  const x = over ? first.left : last.right - CHIP.w, y = over ? first.top - CHIP.h - 8 : last.bottom + 8;
  return { x: Math.max(view.left + 8, Math.min(x, view.right - CHIP.w - 8)), y: Math.max(view.top + 6, Math.min(y, view.bottom - CHIP.h - 8)) };
}

export interface ArticleHighlightsProps {
  store: Store; state: State; of: ArticleOf; scroller: RefObject<HTMLElement>;
  /** Changes when other text is on the page. */
  text: unknown;
  short?: Short;
  jump: Jump | null;
  /** Said before the page is scrolled to a highlight, which is not reading. */
  onJump: () => void;
  /** The highlight asked for is in the part of the post that is not here yet. */
  onWhole: () => void;
  /** The paragraph being read aloud, if one is. */
  aloud: { readonly current: Range | null };
}

export function ArticleHighlights({ store, state, of, scroller, text, short, jump, onJump, onWhole, aloud }: ArticleHighlightsProps) {
  const id = articleId(of.url);
  const items = useMemo(() => state.marked.find((a) => a.id === id)?.items ?? NONE, [state.marked, id]);
  const [last, setPage] = useState<{ read: PageText; letters: Letters; of: unknown } | null>(null);
  /** The text that is on the page now: for one draw after it changed, the one before is still at hand. */
  const page = last?.of === text ? last : null;
  const layer = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<Record<string, { around: Box; lines: Box[] }>>({});
  const [chip, setChip] = useState<{ x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; from?: HTMLElement } | null>(null);
  const [noting, setNoting] = useState<string | null>(null);
  const [stop, setStop] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);

  useLayoutEffect(() => {
    const body = scroller.current?.querySelector(".art-body");
    const read = body ? readText([body]) : null;
    setPage(read && { read, letters: lettersOf(read.text), of: text });
  }, [text]);

  const { drawn, lost } = useMemo(() => {
    const drawn: Placed[] = [], lost: string[] = [];
    if (page) for (const h of items) {
      const at = locate(page.letters, h), range = at && page.read.rangeOf(at);
      if (at && range) drawn.push({ id: h.id, color: h.color, range, words: h.text, from: at.from, to: at.to }); else lost.push(h.id);
    }
    drawn.sort((a, b) => a.from - b.from);
    return { drawn, lost };
  }, [page, items]);

  // -------------------------------------------------- drawing
  const measure = useCallback(() => {
    const at = layer.current?.getBoundingClientRect();
    if (at) setBoxes(Object.fromEntries(drawn.map((d) => [d.id, { around: inside(d.range.getBoundingClientRect?.() ?? new DOMRect(), at), lines: paints() ? [] : rectsOf(d.range).map((r) => inside(r, at)) }])));
  }, [drawn]);
  useLayoutEffect(() => {
    paint(drawn);
    if (!drawn.length) { setBoxes((b) => (Object.keys(b).length ? {} : b)); return; }
    measure();
    const art = scroller.current?.querySelector(".art");
    if (typeof ResizeObserver !== "function" || !art) return;
    const seen = new ResizeObserver(() => measure());
    seen.observe(art);
    return () => seen.disconnect();
  }, [drawn]);
  useEffect(() => unpaint, []);
  // The list says which ones are not in the text any more; of a text that is not whole, nobody can say.
  useEffect(() => {
    if (!page || !items.length) return;
    const was = store.state.lost, gone = new Set(short ? [] : lost), mine = items.map((h) => h.id);
    if (mine.every((m) => was.has(m) === gone.has(m))) return;
    store.set({ lost: new Set([...[...was].filter((x) => !mine.includes(x)), ...gone]) });
  }, [page, items, lost, short]);

  // -------------------------------------------------- choosing words
  const chosen = (): Range | null => {
    const sel = document.getSelection(), art = scroller.current?.querySelector(".art-body");
    if (!sel || sel.isCollapsed || !sel.rangeCount || !art || !id) return null;
    const r = sel.getRangeAt(0), all = scroller.current?.querySelector(".art");
    return all?.contains(r.startContainer) && all.contains(r.endContainer) && r.intersectsNode(art) ? r : null;
  };
  const passage = (r: Range | null) => {
    if (!page || !r) return null;
    const a = anchorOf(page.letters, page.read.placeOf(r.startContainer, r.startOffset), page.read.placeOf(r.endContainer, r.endOffset), HIGHLIGHTS.text);
    if (!a) return null;
    const from = page.letters.from[a.place] ?? 0, to = page.letters.to[a.place + lettersOf(a.text).letters.length - 1] ?? from;
    return { a, under: drawn.filter((d) => d.from < to && from < d.to).map((d) => d.id) };
  };
  const mark = async (withNote = false) => {
    const words = chosen(), got = passage(words ?? aloud.current);
    if (!got) {
      if (id) store.toast({ text: "Choose some words in the article first." });
      return;
    }
    const { cut, ...highlight } = got.a;
    setChip(null);
    const made = await addHighlight(store, of, highlight, got.under);
    if (!made) return;
    if (words) document.getSelection()?.removeAllRanges();
    if (cut) store.toast({ text: "The first part is highlighted.", sub: `One highlight holds ${HIGHLIGHTS.text.toLocaleString()} characters.` });
    if (withNote) setNoting(made.id);
  };
  /** Words chosen with the pointer are taken whole as it is let go, for the highlight and for Mini's own card (Save to Notes, Copy). */
  const takeWhole = () => {
    const sel = document.getSelection(), art = scroller.current?.querySelector(".art-body"), r = chosen();
    if (!sel || !page || !r || !art?.contains(r.startContainer) || !art.contains(r.endContainer)) return;
    const from = page.read.placeOf(r.startContainer, r.startOffset), to = page.read.placeOf(r.endContainer, r.endOffset), whole = wholeWords(page.read.text, { from, to });
    const range = to > from && (whole.from !== from || whole.to !== to) ? page.read.rangeOf(whole) : null;
    if (!range) return;
    // Drawn from its end to its start, it stays so: Shift and an arrow go on from the end the person moved.
    const back = sel.anchorNode === r.endContainer && sel.anchorOffset === r.endOffset;
    if (back) sel.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
    else sel.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
  };
  const now = useRef({ mark, chosen, passage, takeWhole, drawn, noting });
  now.current = { mark, chosen, passage, takeWhole, drawn, noting };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let held = false, frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = held ? null : now.current.chosen(), at = layer.current?.getBoundingClientRect(), lines = r ? rectsOf(r) : [];
        const first = lines[0], last = lines.at(-1);
        if (!r || !at || !first || !last || !now.current.passage(r)) { setChip(null); return; }
        const to = chipPlace(first, last, el.getBoundingClientRect(), window.innerHeight);
        setChip({ x: to.x - at.left, y: to.y - at.top });
      });
    };
    const down = (e: Event) => { if ((e.target as Element | null)?.closest?.(".mark-chip")) return; held = true; };
    const up = () => { if (held) { held = false; place(); } };
    // Before the SDK's own listener reads what is chosen.
    const letGo = (e: MouseEvent) => { if (e.button === 0) now.current.takeWhole(); };
    const press = (e: MouseEvent) => {
      if ((e.target as Element).closest("a, button") || !(document.getSelection()?.isCollapsed ?? true)) return;
      const hit = drawnAt(now.current.drawn, e.clientX, e.clientY);
      if (hit) setMenu({ id: hit.id, x: e.clientX, y: e.clientY + 8 });
    };
    let over = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || over || !now.current.drawn.length) return;
      over = requestAnimationFrame(() => { over = 0; el.toggleAttribute("data-on-mark", !!drawnAt(now.current.drawn, e.clientX, e.clientY)); });
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "h" || editable(e.target) || covered()) return;
      e.preventDefault();
      void now.current.mark();
    };
    document.addEventListener("selectionchange", place);
    window.addEventListener("pointerdown", down); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    document.addEventListener("mouseup", letGo, true); window.addEventListener("keydown", key);
    el.addEventListener("click", press); el.addEventListener("pointermove", move);
    return () => {
      cancelAnimationFrame(frame); cancelAnimationFrame(over);
      document.removeEventListener("selectionchange", place);
      window.removeEventListener("pointerdown", down); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      document.removeEventListener("mouseup", letGo, true); window.removeEventListener("keydown", key);
      el.removeEventListener("click", press); el.removeEventListener("pointermove", move);
    };
  }, []);

  // -------------------------------------------------- opened at a highlight
  const seen = useRef({ n: 0, asked: 0 });
  useEffect(() => {
    if (!jump || !page || seen.current.n === jump.n || !items.some((h) => h.id === jump.id)) return;
    const to = drawn.find((d) => d.id === jump.id);
    if (!to && short) { if (short !== "bare" && seen.current.asked !== jump.n) { seen.current.asked = jump.n; onWhole(); } return; }
    seen.current.n = jump.n;
    if (!to) { store.toast({ text: "These words are not in the article any more.", sub: "They stay under Highlights." }); return; }
    setStop(to.id);
    // After the page has gone back to where the person stopped reading.
    requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      onJump();
      bringIntoSight(el, to.range);
      setLit(to.id);
      layer.current?.querySelector<HTMLElement>(`[data-mark="${to.id}"]`)?.focus({ preventScroll: true });
    });
  }, [jump, page, drawn, short]);
  useEffect(() => {
    if (!lit) return;
    light(now.current.drawn.find((d) => d.id === lit)?.range ?? null);
    const t = setTimeout(() => setLit(null), 1600);
    return () => { clearTimeout(t); light(null); };
  }, [lit]);

  // -------------------------------------------------- the menu of one highlight
  const open = menu && items.find((h) => h.id === menu.id), note = noting && items.find((h) => h.id === noting);
  const closeMenu = () => { const back = menu?.from; setMenu(null); (back?.isConnected ? back : scroller.current)?.focus({ preventScroll: true }); };
  // A highlight that is removed takes its button with it: the keyboard stays in the article.
  const focused = useRef(false);
  useLayoutEffect(() => { if (focused.current && document.activeElement === document.body && !covered()) { focused.current = false; scroller.current?.focus({ preventScroll: true }); } }, [drawn]);
  const tab = drawn.some((d) => d.id === stop) ? stop : drawn[0]?.id;
  const step = (e: KeyboardEvent, i: number) => {
    const by = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0, to = drawn[i + by];
    if (!by || !to || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    setStop(to.id);
    if (scroller.current) { onJump(); bringIntoSight(scroller.current, to.range, !reducedMotion()); }
    layer.current?.querySelector<HTMLElement>(`[data-mark="${to.id}"]`)?.focus({ preventScroll: true });
  };

  return (
    <>
      <div class="mark-layer" ref={layer}>
        {drawn.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: a group of buttons over the text, not a set of fields
          <div role="group" aria-label="Your highlights in this article">
            {drawn.map((d, i) => {
              const at = boxes[d.id];
              return (
                <button key={d.id} type="button" class="mark-stop" data-mark={d.id} data-color={d.color} tabIndex={d.id === tab ? 0 : -1} aria-haspopup="menu"
                  aria-label={`${d.words.slice(0, 200)}${items.find((h) => h.id === d.id)?.note ? ", with a note" : ""}`} style={at && box(at.around)}
                  onFocus={() => { focused.current = true; setStop(d.id); }} onKeyDown={(e) => step(e, i)}
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(), v = scroller.current?.getBoundingClientRect(); setMenu({ id: d.id, x: r.left, y: Math.min(r.bottom + 4, (v?.bottom ?? r.bottom) - 40), from: e.currentTarget }); }} />
              );
            })}
          </div>
        )}
        {drawn.flatMap((d) => (boxes[d.id]?.lines ?? []).map((b, i) => <i key={`${d.id}:${i}`} class="mark-box" data-lit={lit === d.id ? "" : undefined} data-color={d.color} aria-hidden="true" style={box(b)} />))}
        {chip && (
          <div class="mark-chip" role="toolbar" aria-label="Chosen words" style={{ left: `${chip.x}px`, top: `${chip.y}px` }} onMouseDown={(e) => e.preventDefault()}>
            <button type="button" class="mark-go" title="Highlight these words (H)" onClick={() => void mark()}><i class="mark-pen" data-color="yellow" aria-hidden="true" />Highlight<Kbd>H</Kbd></button>
            <IconButton icon="edit" size={14} label="Highlight and add a note" onClick={() => void mark(true)} />
          </div>
        )}
      </div>
      {menu && open && id && (
        <Popover x={menu.x} y={menu.y} width={224} label="Highlight" onClose={closeMenu}>
          {open.note && <p class="mark-note"><Icon name="edit" size={12} /><span dir="auto">{open.note}</span></p>}
          <HighlightItems store={store} article={id} h={open} close={closeMenu} onNote={() => setNoting(open.id)} />
        </Popover>
      )}
      {note && id && <NoteDialog store={store} article={id} h={note} onClose={() => setNoting(null)} />}
    </>
  );
}
const box = (b: Box) => ({ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
