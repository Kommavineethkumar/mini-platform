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
/** Keys that scroll the reading pane themselves; a key that jumps starts a new `seq` instead. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** Hold a jump's block (or else its page) 84 px below the top of the pane while the layout settles. Sections not yet
 *  drawn stand in at their `contain-intrinsic-size` and shrink or grow when Chrome first lays them out, which can be
 *  frames after the jump, so the placement is re-applied on every size change of the reading view (a `ResizeObserver`
 *  delivers it after layout, before paint). The hold ends for good when the person scrolls, a new jump starts, the view
 *  goes away, or the size has been quiet for `QUIET_FRAMES` frames. `blockRef` names the jump's block and is cleared
 *  when the hold ends, unless a newer jump has written it meanwhile. */
export function useReflowScroll(scroller: { current: HTMLElement | null }, enabled: boolean, seq: number, page: number, blockRef: { current: string | null }) {
  const last = useRef(-1);
  // `page` is read when the jump starts, not tracked: the pane reports pages while it is held, and a re-run would end
  // the hold. Only a new jump or the view going away does.
  const pageRef = useRef(page);
  pageRef.current = page;
  useEffect(() => {
    if (!enabled || seq === last.current) return;
    last.current = seq;
    const el = scroller.current;
    if (!el) return;
    const block = blockRef.current, target = pageRef.current;
    const find = () => (block && el.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(block)}"]`)) || el.querySelector<HTMLElement>(`.rpage[data-page="${target}"]`);
    let held = true, quiet = 0, raf = 0;
    const go = () => { const t = find(); if (held && t) scrollWithin(el, t); };
    const observer = new ResizeObserver(() => { quiet = 0; go(); });
    const tick = () => { if (++quiet >= QUIET_FRAMES) release(); else raf = requestAnimationFrame(tick); };
    const onKey = (e: KeyboardEvent) => { if (SCROLL_KEYS.has(e.key)) release(); };
    const inputs = ["wheel", "touchstart", "pointerdown"] as const;
    // Ends the hold, once. The block is cleared only if it is still this jump's: a newer jump may have written its own.
    function release() {
      if (!held) return;
      held = false;
      observer.disconnect();
      cancelAnimationFrame(raf);
      for (const t of inputs) el!.removeEventListener(t, release);
      window.removeEventListener("keydown", onKey, true);
      if (blockRef.current === block) blockRef.current = null;
    }
    for (const t of inputs) el.addEventListener(t, release, { passive: true });
    window.addEventListener("keydown", onKey, true);
    go();
    observer.observe(el.querySelector(".reflow") ?? el);
    raf = requestAnimationFrame(tick);
    // A new jump, the view switching away or unmounting. Clearing an unchanged block here means a later page jump never
    // goes to this jump's block; the cost is that a repeat jump to the same block, made before this one settled, lands
    // on the block's page rather than the block.
    return release;
  }, [enabled, seq]);
}
