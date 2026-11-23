// The reflow reading view: the document model rendered as a single readable column that fits any width, with the
// person's text size and line height. Pure Preact elements (PDF text is never parsed as markup). It is a real
// <article> with headings, lists and tables, so a screen reader gets the document's structure, not a pile of canvases.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { normalizeText, type Block, type ReadingModel, type Span } from "./reading/model";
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
  const first = model.pages[0]?.blocks[0];
  const titleBlock = first?.type === "heading" && normalizeText(title) !== "" && normalizeText(first.text) === normalizeText(title) ? first : null;
  return (
    <article class="reflow" aria-label={`${title}, reading view`} style={{ fontSize: `${fontPx}px`, lineHeight }}>
      <h1 class={titleBlock ? "sr" : "rtitle"}>{title}</h1>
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

/** Keep a block or page in view; layout shifts as `content-visibility` sections render, so settle in two passes. */
export function useReflowScroll(scroller: { current: HTMLElement | null }, enabled: boolean, seq: number, page: number, blockRef: { current: string | null }) {
  const last = useRef(-1);
  useEffect(() => {
    if (!enabled || seq === last.current) return;
    last.current = seq;
    const el = scroller.current;
    if (!el) return;
    const go = () => {
      const block = blockRef.current;
      const target = (block && el.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(block)}"]`)) || el.querySelector<HTMLElement>(`.rpage[data-page="${page}"]`);
      if (target) scrollWithin(el, target);
    };
    go();
    requestAnimationFrame(() => { go(); blockRef.current = null; });
  }, [enabled, seq, page]);
}
