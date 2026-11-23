// The reflow reading view: the document model rendered as a single readable column that fits any width, with the
// person's text size and line height. Pure Preact elements (PDF text is never parsed as markup). It is a real
// <article> with headings, lists and tables, so a screen reader gets the document's structure, not a pile of canvases.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { Block, ReadingModel, Span } from "./reading/model";
import { fold } from "./reading/queries";

/** Spans with every match of `query` wrapped in <mark>. Folding keeps one character per character, so offsets line up. */
export function Spans({ spans, query }: { spans: Span[]; query?: string }): JSX.Element {
  const q = query ? fold(query.trim()) : "";
  const wrap = (s: Span, content: ComponentChildren, key: number) => {
    let node: ComponentChildren = content;
    if (s.i) node = <i>{node}</i>;
    if (s.b) node = <b>{node}</b>;
    return <>{node}</>;
  };
  if (!q) return <>{spans.map((s, i) => wrap(s, s.t, i))}</>;
  // Match across the whole run of text so a phrase split between styled spans is still found.
  const full = spans.map((s) => s.t).join("");
  const hay = fold(full);
  const ranges: [number, number][] = [];
  for (let at = hay.indexOf(q); at >= 0; at = hay.indexOf(q, at + q.length)) ranges.push([at, at + q.length]);
  if (!ranges.length) return <>{spans.map((s, i) => wrap(s, s.t, i))}</>;
  const out: JSX.Element[] = [];
  let pos = 0;
  spans.forEach((s, i) => {
    const start = pos, end = pos + s.t.length;
    pos = end;
    const parts: ComponentChildren[] = [];
    let cursor = start;
    for (const [a, b] of ranges) {
      if (b <= cursor || a >= end) continue;
      const from = Math.max(a, cursor), to = Math.min(b, end);
      if (from > cursor) parts.push(s.t.slice(cursor - start, from - start));
      parts.push(<mark class="hit">{s.t.slice(from - start, to - start)}</mark>);
      cursor = to;
    }
    if (cursor < end) parts.push(s.t.slice(cursor - start));
    out.push(wrap(s, parts, i));
  });
  return <>{out}</>;
}

const HEADING = { 1: "h2", 2: "h3", 3: "h4" } as const;

function BlockView({ block, query }: { block: Block; query: string }): JSX.Element | null {
  const common = { "data-block-id": block.id };
  switch (block.type) {
    case "heading": {
      const Tag = HEADING[block.level];
      return <Tag class={`rh rh${block.level}`} {...common} style={{ fontSize: `${block.scale}em` }}><Spans spans={block.spans} query={query} /></Tag>;
    }
    case "paragraph": return <p {...common}><Spans spans={block.spans} query={query} /></p>;
    case "small": return <p class="small" {...common} style={{ fontSize: `${block.scale}em` }}><Spans spans={block.spans} query={query} /></p>;
    case "quote": return <blockquote {...common}><Spans spans={block.spans} query={query} /></blockquote>;
    case "equation": return <div class="eq" role="math" aria-label={block.text} {...common}>{block.text}</div>;
    case "code": return <pre tabIndex={0} aria-label="Code" {...common}><code>{block.code}</code></pre>;
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return <Tag {...common}>{block.items.map((it, i) => <li key={i}><Spans spans={it} query={query} /></li>)}</Tag>;
    }
    case "table":
      return <div class="tablewrap" tabIndex={0} role="region" aria-label="Table" {...common}><table><tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((c, i) => (c.header ? <th scope="col" key={i}><Spans spans={c.spans} query={query} /></th> : <td key={i}><Spans spans={c.spans} query={query} /></td>))}</tr>)}</tbody></table></div>;
  }
}

export interface ReflowProps {
  model: ReadingModel;
  title: string;
  query: string;
  fontPx: number;
  lineHeight: number;
}

export function Reflow({ model, title, query, fontPx, lineHeight }: ReflowProps) {
  return (
    <article class="reflow" aria-label={`${title}, reading view`} style={{ fontSize: `${fontPx}px`, lineHeight }}>
      <h1 class="rtitle">{title}</h1>
      {model.pages.map((page) => (
        <section class="rpage" data-page={page.pageNumber} aria-label={`Page ${page.label}`} key={page.pageNumber}>
          <div class="pagemark" aria-hidden="true">Page {page.label}</div>
          {page.pending ? <p class="small pending">Reading this page…</p> : page.blocks.map((b) => <BlockView key={b.id} block={b} query={query} />)}
        </section>
      ))}
    </article>
  );
}

/** Scroll position -> page number for a scroller that holds `.rpage[data-page]` sections. */
export function reflowPageAt(scroller: HTMLElement): number {
  const sections = scroller.querySelectorAll<HTMLElement>(".rpage");
  if (!sections.length) return 1;
  const line = scroller.getBoundingClientRect().top + Math.min(120, scroller.clientHeight * 0.25);
  let page = Number(sections[0]!.dataset.page) || 1;
  for (const s of sections) {
    if (s.getBoundingClientRect().top > line) break;
    page = Number(s.dataset.page) || page;
  }
  return page;
}

/** Scroll `el` so `target` sits `offset` px below its top. Never `scrollIntoView`: it also scrolls the document root (even
 *  with overflow hidden), which shifts the whole app inside its Mini frame. */
export function scrollWithin(el: HTMLElement, target: HTMLElement, offset = 84) {
  el.scrollTop = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - offset;
}

/** Frames without a size change of the reading view after which a jump's layout counts as settled (about 170 ms at
 *  60 Hz). Counted in frames, not time: a busy main thread delays frames and layout alike, so a shrink still pending
 *  cannot be outlasted by the count, while a timer could fire before the frame that shrinks. */
const QUIET_FRAMES = 10;
/** Frames from the jump after which the hold ends whatever the quiet count, so a view that keeps resizing cannot hold
 *  the pane (and pull back a reader using an input not listened for) for ever. */
const HOLD_MAX_FRAMES = 60;
/** Keys that scroll the reading pane themselves; a key that jumps starts a new `seq` instead. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** Hold a jump's block (or else its page) 84 px below the top of the pane while the layout settles. Sections not yet
 *  drawn stand in at their `contain-intrinsic-size` and shrink or grow when Chrome first lays them out, which can be
 *  frames after the jump, so the placement is re-applied on every size change of the reading view (a `ResizeObserver`
 *  delivers it after layout, before paint). The hold ends for good when the person scrolls (input on the pane, a key
 *  that scrolls it, or focus moving into the article), a new jump starts, the view goes away, the size has been quiet
 *  for `QUIET_FRAMES` frames, or `HOLD_MAX_FRAMES` frames have passed since the jump.
 *
 *  `blockRef` names the block a jump should land on. Each jump reads it once and empties it at once, so a block is
 *  never carried to a later jump; the hold keeps its own copy. A block counts only if it sits in the section of the
 *  jump's page: a block left from a jump the hook did not see (made while disabled) cannot pull a jump elsewhere. */
export function useReflowScroll(scroller: { current: HTMLElement | null }, enabled: boolean, seq: number, page: number, blockRef: { current: string | null }) {
  const last = useRef(-1);
  // `page` is read when the jump starts, not tracked: the pane reports pages while it is held, and a re-run would end
  // the hold. Only a new jump or the view going away does.
  const pageRef = useRef(page);
  pageRef.current = page;
  useEffect(() => {
    if (!enabled || seq === last.current) return;
    last.current = seq;
    const block = blockRef.current, target = pageRef.current;
    blockRef.current = null;
    const el = scroller.current;
    if (!el) return;
    const section = `.rpage[data-page="${target}"]`;
    // Looked up on every write: the block may be rendered only once the reading model arrives, during the hold.
    const onPage = (b: HTMLElement | null) => (b?.closest(".rpage[data-page]")?.matches(section) ? b : null);
    const find = () => (block && onPage(el.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(block)}"]`))) || el.querySelector<HTMLElement>(section);
    let held = true, quiet = 0, age = 0, raf = 0;
    const go = () => { const t = find(); if (held && t) scrollWithin(el, t); };
    const observer = new ResizeObserver(() => { quiet = 0; go(); });
    const tick = () => { if (++quiet >= QUIET_FRAMES || ++age >= HOLD_MAX_FRAMES) release(); else raf = requestAnimationFrame(tick); };
    const onKey = (e: KeyboardEvent) => { if (SCROLL_KEYS.has(e.key)) release(); };
    // Focus moving into the article (Tab, a screen reader) scrolls the pane to it. Focus on the pane itself does not.
    const onFocus = (e: FocusEvent) => { if (e.target instanceof Element && e.target !== el && e.target.closest(".reflow")) release(); };
    const inputs = ["wheel", "touchstart", "pointerdown"] as const;
    // Ends the hold, once: a new jump, the view switching away or unmounting, or any of the reasons above.
    function release() {
      if (!held) return;
      held = false;
      observer.disconnect();
      cancelAnimationFrame(raf);
      for (const t of inputs) el!.removeEventListener(t, release);
      el!.removeEventListener("focusin", onFocus);
      window.removeEventListener("keydown", onKey, true);
    }
    for (const t of inputs) el.addEventListener(t, release, { passive: true });
    el.addEventListener("focusin", onFocus);
    window.addEventListener("keydown", onKey, true);
    go();
    observer.observe(el.querySelector(".reflow") ?? el);
    raf = requestAnimationFrame(tick);
    return release;
  }, [enabled, seq]);
}
