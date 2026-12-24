// "Terms explained" (Labs): the small card with a term's own definition, on the pages and in the reading view. It comes when the
// pointer rests on a term, when a marked one takes focus, and when one is pressed; nothing on the page is marked until then but
// the first use on each page of the reading view. It also holds the way back after going to a definition. What a reference points
// to (references.ts) comes in the same card.
import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, placeCard } from "@mini/kit";
import { lazyPanel } from "../lazyPanel";
import { useKnown } from "../learn/known";
import type { Definition, Term, TermIndex, TermUse } from "./terms";
import type { LabsApi } from "./useReaderLabs";

const LearnLayer = lazyPanel(() => import("../learn/LearnLayer").then((m) => m.LearnLayer));

/** How long the pointer rests on a term before its card comes, and how long the card waits once it has left. */
const OPEN_MS = 350, CLOSE_MS = 250;
const CARD_W = 320, EDGE = 8;

interface Rect { x: number; y: number; w: number; h: number }
/** A term where it is used: its boxes on screen, and what it was found in. */
interface Spot { term: Term; rects: Rect[]; block?: string; el?: HTMLElement }
type How = "rest" | "press" | "focus";

const TEXT = 3;
/** The running text round a text node, as the pages and the reading view hold it, with where each node starts in it. */
export function runOf(node: Text): { text: string; nodes: { node: Text; at: number }[] } | null {
  const el = node.parentElement;
  const layer = el?.closest(".textLayer");
  const nodes: { node: Text; at: number }[] = [];
  let text = "";
  const add = (n: Node | null) => { if (n?.nodeType === TEXT) { nodes.push({ node: n as Text, at: text.length }); text += (n as Text).data; } };
  if (layer) {
    // A line's words are neighbouring spans, with a <br> after each line: a term can run on over both.
    const all = [...layer.querySelectorAll("span:not(.markedContent), br")], i = all.indexOf(el as Element);
    if (i < 0) return null;
    for (const x of all.slice(Math.max(0, i - 6), i + 7)) if (x.tagName === "BR") text += " "; else add(x.firstChild);
    return { text, nodes };
  }
  const box = el?.closest(".reflow [data-block-id]") ? el.closest("p, li, td, th, blockquote") : null;
  if (!box) return null;
  const walk = box.ownerDocument.createTreeWalker(box, 4);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) add(n);
  return { text, nodes };
}

type CaretDoc = Document & { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null; caretRangeFromPoint?(x: number, y: number): Range | null };
const boxes = (list: Iterable<DOMRect>): Rect[] => [...list].filter((r) => r.width > 0 && r.height > 0).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));

/** The term under a point on screen, or null. */
export function termAt(doc: CaretDoc, index: TermIndex, x: number, y: number): Spot | null {
  const p = doc.caretPositionFromPoint?.(x, y), r = p ? null : doc.caretRangeFromPoint?.(x, y);
  const node = p?.offsetNode ?? r?.startContainer, offset = p?.offset ?? r?.startOffset ?? 0;
  if (node?.nodeType !== TEXT) return null;
  const run = runOf(node as Text), here = run?.nodes.find((n) => n.node === node);
  if (!run || !here) return null;
  // The caret falls after the last letter as easily as before it.
  const use = index.at(run.text, here.at + offset) ?? (offset > 0 ? index.at(run.text, here.at + offset - 1) : null);
  return use && spotOf(doc, node as Text, run, use, x, y);
}

/** The reference under a link the PDF put over its own words: the link takes the caret, so the words are looked for under it. */
export function referenceUnder(doc: Document, index: TermIndex, x: number, y: number): Spot | null {
  const span = doc.elementsFromPoint?.(x, y).find((e) => e.closest(".textLayer") && e.firstChild?.nodeType === TEXT), node = span?.firstChild as Text | undefined;
  const run = node && runOf(node);
  if (!run) return null;
  for (const use of index.uses(run.text)) {
    const at = use.term.reference ? spotOf(doc, node, run, use, x, y) : null;
    if (at) return at;
  }
  return null;
}

/** A use's boxes on screen, or null when the point is not on them. */
function spotOf(doc: Document, node: Text, run: NonNullable<ReturnType<typeof runOf>>, use: TermUse, x: number, y: number): Spot | null {
  const rects: Rect[] = [];
  for (const n of run.nodes) {
    const from = Math.max(use.start, n.at) - n.at, to = Math.min(use.end, n.at + n.node.length) - n.at;
    if (to <= from) continue;
    const range = doc.createRange();
    range.setStart(n.node, from);
    range.setEnd(n.node, to);
    rects.push(...boxes(range.getClientRects()));
  }
  // The nearest text answers for a point in a margin too: only a point on the term counts.
  if (!rects.some((b) => x >= b.x - 1 && x <= b.x + b.w + 1 && y >= b.y - 2 && y <= b.y + b.h + 2)) return null;
  const block = (node.parentElement?.closest<HTMLElement>("[data-block-id]"))?.dataset.blockId;
  return { term: use.term, rects, ...(block ? { block } : {}) };
}

/** The part of the Reader the pages show in: under the toolbar, and beside whichever panels are open. In client coordinates. */
function openArea(root: HTMLElement, b: DOMRect): { x: number; y: number; w: number; h: number } {
  let left = b.left, right = b.left + b.width;
  for (const el of root.querySelectorAll(".side")) {
    const s = el.getBoundingClientRect();
    if (s.width <= 0 || s.width > b.width * 0.7) continue; // over the pages, not beside them
    if (s.left - b.left < 1) left = Math.max(left, s.right); else right = Math.min(right, s.left);
  }
  const bar = root.querySelector('[role="toolbar"]:not(.away)')?.getBoundingClientRect(), top = bar && bar.height > 0 ? Math.max(b.top, bar.bottom) : b.top;
  return { x: left, y: top, w: right - left, h: b.top + b.height - top };
}

export function TermLayer({ api, index, stage, root, next }: { api: LabsApi; index: TermIndex; stage: { current: HTMLElement | null }; root: { current: HTMLElement | null };
  /** What else can be done with what a card is about: the paper "[12]" stands for (refs/). `close` puts the card away. */
  next?(t: Term, close: () => void): ComponentChildren }) {
  const [spot, setSpot] = useState<Spot | null>(null);
  const [card, setCard] = useState<{ spot: Spot; how: How } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const cardNow = useRef(card);
  cardNow.current = card;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const apiRef = useRef(api);
  apiRef.current = api;

  const later = (fn: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(fn, ms); };
  const close = useCallback((refocus = false) => {
    clearTimeout(timer.current);
    const now = cardNow.current;
    if (refocus && now && cardRef.current?.contains(document.activeElement)) (now.spot.el?.isConnected ? now.spot.el : stage.current)?.focus({ preventScroll: true });
    setCard(null);
    setSpot(null);
  }, []);
  const show = (s: Spot, how: How) => { clearTimeout(timer.current); setSpot(s); setCard({ spot: s, how }); };

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const doc = el.ownerDocument as CaretDoc;
    const inCard = (t: EventTarget | null) => t instanceof Node && !!cardRef.current?.contains(t);
    const idle = (e: MouseEvent) => !(e.target as Element | null)?.closest?.("a, button, input");
    const marked = (t: EventTarget | null): Spot | null => {
      const m = t instanceof HTMLElement ? t.closest<HTMLElement>("[data-term]") : null, term = m && index.terms.find((x) => x.key === m.dataset.term);
      return m && term ? { term, rects: boxes(m.getClientRects()), el: m, block: m.closest<HTMLElement>("[data-block-id]")?.dataset.blockId } : null;
    };
    let raf = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch" || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        // Not while the person selects or pans.
        const at = e.buttons !== 0 ? null : idle(e) ? termAt(doc, index, e.clientX, e.clientY) : (e.target as Element).closest(".linkLayer") ? referenceUnder(doc, index, e.clientX, e.clientY) : null;
        const now = cardNow.current;
        if (at) {
          if (now && now.spot.term === at.term) { clearTimeout(timer.current); return; }
          setSpot((s) => (s && s.term === at.term && s.rects[0]?.x === at.rects[0]?.x && s.rects[0]?.y === at.rects[0]?.y ? s : at));
          if (!now || now.how === "rest") later(() => show(at, "rest"), OPEN_MS);
        } else if (now?.how === "rest") later(() => close(), CLOSE_MS);
        else if (!now) { clearTimeout(timer.current); setSpot(null); }
      });
    };
    const leave = (e: PointerEvent) => {
      if (inCard(e.relatedTarget)) return;
      if (cardNow.current?.how === "rest") later(() => close(), CLOSE_MS); else if (!cardNow.current) { clearTimeout(timer.current); setSpot(null); }
    };
    const click = (e: MouseEvent) => {
      if (!idle(e) || !(doc.getSelection?.()?.isCollapsed ?? true)) return;
      const at = marked(e.target) ?? termAt(doc, index, e.clientX, e.clientY);
      if (at) show(at, "press"); else if (cardNow.current) close();
    };
    const focus = (e: FocusEvent) => { const at = marked(e.target); if (at && cardNow.current?.how !== "press") { show(at, "focus"); const d = at.term.definitions[0]; if (d) apiRef.current.deps.say(`${at.term.term}: ${d.long ?? d.text}`); } };
    const blur = (e: FocusEvent) => { if (cardNow.current?.spot.el && e.target === cardNow.current.spot.el && !inCard(e.relatedTarget)) close(); };
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || (e.key !== "Enter" && e.key !== " ")) return;
      const at = marked(e.target);
      if (!at) return;
      e.preventDefault();
      e.stopPropagation();
      show(at, "press");
      requestAnimationFrame(() => cardRef.current?.querySelector<HTMLElement>("button")?.focus());
    };
    const scroll = () => {
      const now = cardNow.current;
      if (!now) { setSpot(null); clearTimeout(timer.current); return; }
      // A marked term brought into view by its own focus keeps its card, which follows it; any other goes.
      if (now.spot.el?.isConnected) setCard({ ...now, spot: { ...now.spot, rects: boxes(now.spot.el.getClientRects()) } }); else close(true);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !cardNow.current || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("click", click);
    el.addEventListener("focusin", focus);
    el.addEventListener("focusout", blur);
    el.addEventListener("keydown", key);
    el.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("resize", scroll);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer.current);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("click", click);
      el.removeEventListener("focusin", focus);
      el.removeEventListener("focusout", blur);
      el.removeEventListener("keydown", key);
      el.removeEventListener("scroll", scroll);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("resize", scroll);
    };
  }, [index]);
  useEffect(() => { close(); }, [index]);

  // Beside the term, inside the pane; measured once it is drawn, before it is seen.
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const box = root.current?.getBoundingClientRect();
  const known = useKnown(), doc = api.deps.session.state;
  const width = Math.min(CARD_W, Math.max(200, (box?.width || CARD_W + 2 * EDGE) - 2 * EDGE));
  useLayoutEffect(() => {
    const el = cardRef.current, r = card?.spot.rects[0], b = root.current?.getBoundingClientRect();
    if (!el || !b) { setAt(null); return; }
    const area = openArea(root.current as HTMLElement, b), size = { w: width, h: el.offsetHeight };
    const anchor = r ? { x: r.x - area.x, y: r.y - area.y, w: r.w, h: r.h } : { x: EDGE, y: EDGE, w: 0, h: 0 };
    const to = placeCard(anchor, size, [], area) ?? { x: Math.max(EDGE, Math.min(anchor.x, area.w - size.w - EDGE)), y: Math.max(EDGE, area.h - size.h - EDGE) };
    setAt({ x: to.x + area.x - b.left, y: to.y + area.y - b.top });
  }, [card, width]);

  const go = (t: Term, d: Definition) => { const block = card?.spot.block; close(); api.visit(definitionTarget(t, d), t.reference ? "references" : "terms", block); stage.current?.focus({ preventScroll: true }); };
  return (
    <>
      {spot && box && !spot.el && spot.rects.map((r, i) => <span key={i} class="term-under" aria-hidden="true" data-known={known.steps.get(spot.term.key)} style={{ left: `${r.x - box.left}px`, top: `${r.y - box.top + r.h}px`, width: `${r.w}px` }} />)}
      {card && (
        <div ref={cardRef} class="term-card" role="dialog" aria-label={card.spot.term.reference ? `What ${card.spot.term.term} points to` : `${card.spot.term.term}, as this PDF defines it`} data-mini-region="term" data-mini-region-label={card.spot.term.reference ? "Reference" : "Definition"}
          style={{ width: `${width}px`, left: `${at?.x ?? 0}px`, top: `${at?.y ?? 0}px`, visibility: at ? undefined : "hidden" }}
          onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={() => { if (card.how === "rest") later(() => close(), CLOSE_MS); }}
          onFocusOut={(e) => { const to = e.relatedTarget; if (to instanceof Node && !cardRef.current?.contains(to) && to !== card.spot.el) close(); }}>
          <TermCard term={card.spot.term} onGo={(d) => go(card.spot.term, d)} />
          {api.learn?.card(card.spot.term)}
          {next?.(card.spot.term, () => close(true))}
        </div>
      )}
      {api.on.learn && api.terms && typeof api.terms === "object" && (
        <LearnLayer key={doc.generation} api={api} index={api.terms.index} path={doc.path} title={doc.title || doc.name} onLoadFailed={() => api.deps.problem("Couldn’t load the tool for learning words. Your PDF is still open.")} />
      )}
      {api.back && (
        <div class="term-back" data-mini-region="way-back" data-mini-region-label="Way back">
          <Button size="sm" icon="left" onClick={() => { api.goBack(); stage.current?.focus({ preventScroll: true }); }}>Back to page {api.back.label}</Button>
          <button type="button" class="tool plain" aria-label="Stay here" title="Stay here" onClick={api.forgetBack}><Icon name="x" size={12} /></button>
        </div>
      )}
    </>
  );
}

/** Where a definition stands, with the term itself marked in it. */
export function definitionTarget(t: Term, d: Definition) {
  const i = d.on.indexOf(t.term);
  return { page: d.page, blockId: d.blockId, text: d.on, marks: i < 0 ? [] : [[i, i + t.term.length] as const] };
}

/** The document's words with the term they define in bold, so it is found at once in a long sentence. */
export function Defined({ text, term }: { text: string; term: string }): JSX.Element {
  const quoted = /[“"„«‘'(]/, all: number[] = [];
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) all.push(i);
  const i = all.find((k) => quoted.test(text[k - 1] ?? "")) ?? all[0];
  return <span>{i === undefined ? text : [text.slice(0, i), <b key="t">{term}</b>, text.slice(i + term.length)]}</span>;
}

function TermCard({ term, onGo }: { term: Term; onGo(d: Definition): void }): JSX.Element {
  const many = term.definitions.length > 1;
  return (
    <>
      <p class="term-name"><b>{term.term}</b>{many && <span class="labs-sub">Defined in {term.definitions.length} places</span>}</p>
      <div class="term-defs">
        {term.definitions.map((d, i) => (
          <div key={i} class="term-def">
            {d.long && <p class="term-long">{d.long}</p>}
            {d.text && <p class={d.long ? "labs-sub" : undefined}><Defined text={d.text} term={term.term} /></p>}
            <div class="term-foot"><span class="labs-sub">Page {d.label}</span><Button size="sm" kind="ghost" onClick={() => onGo(d)} label={many ? `Go to the definition on page ${d.label}` : undefined}>{term.reference ? "Go there" : "Go to definition"}</Button></div>
          </div>
        ))}
      </div>
    </>
  );
}
