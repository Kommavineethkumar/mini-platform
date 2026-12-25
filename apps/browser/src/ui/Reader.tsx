import { Fragment } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Condensed, reducedMotion, ZoomControl, ZoomRegion, type Condenser } from "@mini/kit";
import type { ZoomLevel } from "@mini/types";
import type { Article, Block } from "../core/reader";
import { underLinks, type TextLink } from "../core/readerLinks";
import { anchorAll, articleTerms, echoesFor, highlightsFor, marksByBlock, runsOf } from "../core/highlights";
import { highlightStore, highlightsLoaded, jumpFor, loadHighlights, pendingJump, type HighlightPage } from "../highlights";
import { findMatches, nextMatch, type Match } from "../core/typesetPages";
import { quietToast } from "../live";
import { readerFinder, type FindResult } from "../typesetFind";
import { markFound, rangeIn } from "./findMark";
import { HighlightBar, HighlightRail, jumpTo, useHighlightBar, type RailTab } from "./Highlights";
import { ReaderLink, type ReaderLinks } from "./ReaderLink";
import { ReaderProgress } from "./ReaderProgress";
import { ReaderTableActions } from "./ReaderTableActions";
import { wordCount } from "./reader-progress";

/**
 * `justify` (Typeset Reader): set text justified and hyphenated where the page says its language. On unless turned off.
 * `paged` (Typeset Reader): show the typeset article as pages (a book spread in a wide pane) instead of one scroll. Off unless
 * chosen; kept with the other Reader settings in the Browser's storage on this device, so each device remembers its own.
 */
export interface ReaderPrefs { font: "sans" | "serif" | "mono"; size: number; theme: "light" | "sepia" | "dark"; justify?: boolean; paged?: boolean }
export const DEFAULT_READER: ReaderPrefs = { font: "serif", size: 19, theme: "light" };
// Reader renders its own article title; source headings are subsections of it.
const SECTION_HEADINGS = ["h2", "h2", "h3", "h4", "h5", "h6"] as const;

type Runs = ReturnType<typeof runsOf>;

/** Runs of text with the highlights in them drawn as marks, and the links in them as links. */
function drawn(runs: Runs, at: TextLink[] | undefined, links: ReaderLinks | undefined) {
  const draw = (rs: Runs) => rs.map((r, k) => (r.id ? <mark key={k} class={`hl hl-${r.color}`} data-hl={r.id}>{r.text}</mark> : r.text));
  if (!links || !at?.length) return draw(runs);
  return underLinks(runs, at, (r) => r.text, (r, t) => ({ ...r, text: t }))
    .map((g, k) => (g.url ? <ReaderLink key={k} url={g.url} links={links}>{draw(g.pieces)}</ReaderLink> : draw(g.pieces)));
}

/** One block's text. */
function text(b: Block, marks: ReturnType<typeof marksByBlock> | null, i: number, links: ReaderLinks | undefined) {
  const m = marks?.get(i);
  if (!m?.length && !(links && b.t !== "code" && b.links?.length)) return b.text;
  return drawn(m?.length ? runsOf(b.text, m) : [{ text: b.text }], b.t === "code" ? undefined : b.links, links);
}

/** Pinch to shorten (Labs): who shortens the article, and whether the tab is private (then it asks first). */
export interface ReaderZoom { condenser: Condenser; private: boolean }

/**
 * The Reader's article. With `zoom` (Labs, Pinch to shorten) a pinch shortens the article and a second one leaves one line;
 * highlights stay word for word in the short version. With `gather` (Labs, Gathered highlights, and never on a private tab)
 * the person can mark passages, and they gather in a rail beside the article. `onOpenPage` opens a highlight kept on another
 * page (in Reader, at the passage). `links` says where the article's own links open; without it they are only words.
 */
export function ReaderView({ article, prefs, gather, onOpenPage, zoom, tab, position, links }: { article: Article & { url: string }; prefs: ReaderPrefs; gather?: HighlightPage; onOpenPage?(url: string, id?: string): void; zoom?: ReaderZoom; tab?: RailTab; position?: { top: number }; links?: ReaderLinks }) {
  const scrollEl = useRef<HTMLElement>(null);
  const inEl = useRef<HTMLDivElement>(null);
  const titleEl = useRef<HTMLHeadingElement>(null);
  // Restore this visit before the explicit passage jump runs. A newly extracted visit starts at zero.
  useLayoutEffect(() => {
    if (position && scrollEl.current) scrollEl.current.scrollTop = position.top;
  }, [position]);
  useEffect(() => { if (gather) void loadHighlights(); }, [!!gather]);
  const store = highlightStore.value;
  const items = useMemo(() => (gather ? highlightsFor(store, article.url) : []), [store, article.url, !!gather]);
  const anchored = useMemo(() => (gather ? anchorAll(article.blocks, items) : []), [!!gather, article.blocks, items]);
  const marks = useMemo(() => (gather ? marksByBlock(anchored) : null), [anchored, !!gather]);
  const colors = useMemo(() => new Map(items.map((h) => [h.id, h.color])), [items]);
  const terms = useMemo(() => (gather ? articleTerms(article) : null), [!!gather, article]);
  const echoes = useMemo(() => (gather && terms ? echoesFor(store, article.url, terms) : []), [store, terms, article.url, !!gather]);
  // A passage opened from another page's rail: once the kept highlights are read and drawn, scroll to it and let it glow.
  const loadedNow = highlightsLoaded.value;
  const waiting = gather ? jumpFor(article.url) : null;
  useEffect(() => {
    if (!waiting || !loadedNow) return;
    pendingJump.value = null;
    if (!jumpTo(inEl.current, waiting)) quietToast("That passage isn't on the page any more.");
  }, [waiting, loadedNow]);
  const scroller = useCallback(() => scrollEl.current, []);
  const [bar, closeBar] = useHighlightBar(scroller, article.blocks, colors, !!gather);
  const page = gather ? { ...gather, title: gather.title || article.title } : undefined;
  // Pinch to shorten: a new article starts in full. The text sent is the article's blocks; your highlights are kept word for word.
  // For a private tab the length choice opens a review, and Condensed rechecks consent for changed text.
  // For an ordinary tab that same choice can send immediately, so it belongs to the exact article.
  const lengthScope = zoom?.private ? article.url : article;
  const [length, setLength] = useState<{ scope: typeof lengthScope; level: ZoomLevel }>();
  const level = length?.scope === lengthScope ? length.level : "full";
  const setLevel = (next: ZoomLevel) => setLength({ scope: lengthScope, level: next });
  useEffect(() => setLength(undefined), [lengthScope, !!zoom]);
  const plain = useMemo(() => article.blocks.map((b) => b.text).join("\n\n"), [article.blocks]);
  const keep = useMemo(() => items.flatMap((h) => h.parts.map((p) => p.text)), [items]);
  // Find searches the article shown here, never the web page behind it. A new search starts at the first match in or below view.
  useEffect(() => {
    let last: { q: string; i: number; matches: Match[] } = { q: "", i: -1, matches: [] };
    const at = (block: number) => inEl.current?.querySelector<HTMLElement>(`[data-b="${block}"],[data-tb="${block}"]`) ?? null;
    const find = (q: string, backwards: boolean): FindResult => {
      if (!q) { last = { q, i: -1, matches: [] }; markFound(null); return { found: false, count: 0 }; }
      const fresh = q !== last.q;
      const matches = fresh ? findMatches(article.blocks, q) : last.matches;
      const top = scrollEl.current?.getBoundingClientRect().top ?? 0;
      const from = fresh ? Math.max(0, article.blocks.findIndex((_, k) => (at(k)?.getBoundingClientRect().bottom ?? -Infinity) > top)) : 0;
      const i = nextMatch(matches.length, fresh ? -1 : last.i, backwards, fresh, matches, from);
      last = { q, i, matches };
      const m = matches[i];
      if (!m) { markFound(null); return { found: false, count: 0 }; }
      const el = at(m.block);
      // A table's cells don't hold its text in one run, so a match there shows the table without a mark.
      const range = el?.dataset.b ? rangeIn(el, m.start, m.end) : null;
      markFound(range);
      // A long line of code scrolls sideways in its own box: bring the match into that box too.
      const hit = range?.getBoundingClientRect?.(), box = el?.getBoundingClientRect();
      if (el?.tagName === "PRE" && hit && box && (hit.right > box.right || hit.left < box.left)) el.scrollLeft += hit.left - box.left - box.width / 2;
      el?.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
      return { found: true, count: matches.length, index: i + 1 };
    };
    readerFinder.value = find;
    return () => { if (readerFinder.peek() === find) readerFinder.value = null; markFound(null); };
  }, [article.blocks, level]);
  // The table buttons read the tab as it is when pressed, so a new tab object does not redraw the article.
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const blocks = useMemo(() => article.blocks.map((b, i, all) => {
    switch (b.t) {
      case "h": {
        const Tag = SECTION_HEADINGS[b.level - 1] ?? "h2";
        return <Tag key={i} data-b={i}>{text(b, marks, i, links)}</Tag>;
      }
      case "quote": return <blockquote key={i} data-b={i}>{text(b, marks, i, links)}</blockquote>;
      case "table": {
        const [first, ...rest] = b.rows;
        const wide = Math.max(...b.rows.map((r) => r.length));
        const cells = (r: string[]) => Array.from({ length: wide }, (_, k) => drawn([{ text: r[k] ?? "" }], b.cellLinks?.[b.rows.indexOf(r)]?.[k], links));
        return (
          <Fragment key={i}>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
            <section class="reader-table" data-tb={i} tabIndex={0} aria-label="Table">
              <table>
                {b.head && first && <thead><tr>{cells(first).map((c, k) => <th key={k} scope="col">{c}</th>)}</tr></thead>}
                <tbody>{(b.head ? rest : b.rows).map((r, k) => <tr key={k}>{cells(r).map((c, n) => <td key={n}>{c}</td>)}</tr>)}</tbody>
              </table>
            </section>
            <ReaderTableActions rows={b.rows} head={b.head} page={{ url: article.url, title: article.title }} tab={tabRef} />
          </Fragment>
        );
      }
      // biome-ignore lint/a11y/useSemanticElements: words to read, not a set of form fields
      // biome-ignore lint/a11y/noNoninteractiveTabindex: long lines scroll here, and must be reachable to scroll from the keyboard.
      case "code": return <pre key={i} data-b={i} role="group" tabIndex={0} aria-label="Code">{text(b, marks, i, links)}</pre>;
      case "li": {
        const previous = all[i - 1];
        if (!b.listStart && previous?.t === "li" && previous.ordered === b.ordered) return null;
        const Tag = b.ordered ? "ol" : "ul";
        const children = [<li key={i} data-b={i}>{text(b, marks, i, links)}</li>];
        for (let j = i + 1; j < all.length; j++) {
          const item = all[j];
          if (item?.t !== "li" || item.listStart || item.ordered !== b.ordered) break;
          children.push(<li key={j} data-b={j}>{text(item, marks, j, links)}</li>);
        }
        return <Tag key={i}>{children}</Tag>;
      }
      default: return <p key={i} data-b={i}>{text(b, marks, i, links)}</p>;
    }
  }), [article.blocks, marks, links, article.url, article.title, !!tab?.private]);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
    <article ref={scrollEl} class={`reader ${prefs.theme} ${prefs.font}${gather ? " gathered" : ""}`} aria-label={article.title} tabIndex={0}
      onScroll={position ? e => { position.top = e.currentTarget.scrollTop; } : undefined}>
      <ReaderProgress target={scroller} minutes={article.minutes} focusStart={() => titleEl.current?.focus({ preventScroll: true })} />
      <div ref={inEl} class="reader-in" style={{ fontSize: prefs.size }}>
        <h1 ref={titleEl} class="rt" tabIndex={-1}>{article.title}</h1>
        <div class="rm">{[article.byline, article.siteName, `${article.minutes} min read`, wordCount(article.words)].filter(Boolean).join(" · ")}</div>
        {zoom ? (
          <>
            <div class="reader-zoom"><ZoomControl level={level} onLevel={setLevel} label="Article length" /></div>
            <ZoomRegion level={level} onLevel={setLevel} condenser={zoom.condenser} label="Article" target={scroller}>
              <Condensed key={article.url} text={plain} kind="article" keep={keep} locked={zoom.private} lockedNote="This is a private tab. Shorten it with your model anyway?">{blocks}</Condensed>
            </ZoomRegion>
          </>
        ) : blocks}
      </div>
      {page && <HighlightRail page={page} articleRoot={() => inEl.current} articleText={article.text} echoes={echoes} onOpen={onOpenPage} tab={tab}
        items={anchored.map(({ highlight, parts, found }) => ({ id: highlight.id, color: highlight.color, parts: found ? parts : highlight.parts, found, ...(highlight.note ? { note: highlight.note } : {}) }))} />}
      {page && bar && <HighlightBar target={bar} page={page} onDone={closeBar} />}
    </article>
  );
}

export { ReaderControls } from "./ReaderControls";
