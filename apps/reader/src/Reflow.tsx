// The reflow reading view: the document model rendered as a single readable column that fits any width, with the
// person's text size and line height. Pure Preact elements (PDF text is never parsed as markup). It is a real
// <article> with headings, lists and tables, so a screen reader gets the document's structure, not a pile of canvases.
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { Button } from "@mini/kit";
import { memo } from "preact/compat";
import { useEffect, useRef } from "preact/hooks";
import { TermSpans } from "./labs/TermSpans";
import { Marker } from "./reviewMarks/Marker";
import type { NoteMark } from "./reviewMarks/marks";
import { noteRanges, NoteSpans } from "./reviewMarks/NoteSpans";
import type { ReviewMarks } from "./reviewMarks/useReviewMarks";
import type { TableBlock } from "./labs/useTables";
import type { TermIndex, TermUse } from "./labs/terms";
import type { PassApi, PassPage } from "./passon/switch";
import { StudySpans, StudySpots, studyRanges, type ReadingSpot, type StudyReading } from "./study/ReadingMarks";
import { TeamSpans, TeamSpots, teamRanges, type TeamReading, type TeamSpot } from "./team/ReadingMarks";
import { normalizeText, type Block, type ReadingModel, type Span } from "./reading/model";
import { fold } from "./reading/queries";

/** Spans with every match of `query` wrapped in <mark>. Folding keeps one character per character, so offsets line up. */
export function Spans({ spans, query }: { spans: Span[]; query?: string }): JSX.Element {
  const q = query ? fold(query.trim()) : "";
  const wrap = (s: Span, content: ComponentChildren, key: number) => {
    let node: ComponentChildren = content;
    if (s.i) node = <i>{node}</i>;
    if (s.b) node = <b>{node}</b>;
    return <Fragment key={key}>{node}</Fragment>;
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
      // A match over two styles is two marks: the second says it goes on from the first (markCurrent).
      parts.push(<mark class="hit" data-on={from > a ? "" : undefined}>{s.t.slice(from - start, to - start)}</mark>);
      cursor = to;
    }
    if (cursor < end) parts.push(s.t.slice(cursor - start));
    out.push(wrap(s, parts, i));
  });
  return <>{out}</>;
}

const HEADING = { 1: "h2", 2: "h3", 3: "h4" } as const;

/** The review notes on a block (Labs), and the one looked at. */
interface BlockNotes { marks: readonly NoteMark[]; current: string | null }

/** A run of text with find's matches marked, or else (Terms explained) its terms' first uses, or else the passages with
 *  review notes underlined, or else those teammates highlighted washed, or else the person's own excerpts. */
function Run({ spans, query, uses, notes, team, own }: { spans: Span[]; query: string; uses?: TermUse[]; notes?: BlockNotes; team?: readonly TeamSpot[]; own?: readonly ReadingSpot[] }) {
  if (!query && uses?.length) return <TermSpans spans={spans} uses={uses} />;
  const ranges = !query && notes ? noteRanges(spans, notes.marks, notes.current) : [];
  if (ranges.length) return <NoteSpans spans={spans} ranges={ranges} />;
  const washed = !query && team ? teamRanges(spans, team) : [];
  if (washed.length) return <TeamSpans spans={spans} ranges={washed} />;
  const kept = !query && own ? studyRanges(spans, own) : [];
  return kept.length ? <StudySpans spans={spans} ranges={kept} /> : <Spans spans={spans} query={query} />;
}

function BlockView({ block, query, lit, uses, notes, team, own, onTable }: { own?: readonly ReadingSpot[]; block: Block; query: string; lit?: boolean; notes?: BlockNotes; team?: readonly TeamSpot[]; uses?: TermUse[][]; onTable?: (b: TableBlock) => void }): JSX.Element | null {
  const common = { "data-block-id": block.id, "data-lit": lit ? "" : undefined,
    // A line beside the block, for what cannot be underlined (code, a table, or words that Find or a term marks already).
    "data-noted": notes ? (notes.marks.some((m) => m.key === notes.current) ? "current" : "") : undefined,
    "data-kept": own?.[0]?.hue, "data-teamed": team ? "" : undefined, "data-peer-hue": team?.[0]?.peer.hue };
  // Each passage runs the way its own words do: Arabic and Hebrew from the right.
  const words = { ...common, dir: "auto" } as const;
  switch (block.type) {
    case "heading": {
      const Tag = HEADING[block.level];
      return <Tag class={`rh rh${block.level}`} {...words} style={{ fontSize: `${block.scale}em` }}><Run spans={block.spans} query={query} notes={notes} team={team} own={own} /></Tag>;
    }
    case "paragraph": return <p {...words}><Run spans={block.spans} query={query} uses={uses?.[0]} notes={notes} team={team} own={own} /></p>;
    case "small": return <p class="small" {...words} style={{ fontSize: `${block.scale}em` }}><Run spans={block.spans} query={query} uses={uses?.[0]} notes={notes} team={team} own={own} /></p>;
    case "quote": return <blockquote {...words}><Run spans={block.spans} query={query} uses={uses?.[0]} notes={notes} team={team} own={own} /></blockquote>;
    case "equation": return <div class="eq" role="math" aria-label={block.text} {...common}><Spans spans={[{ t: block.text }]} query={query} /></div>;
    case "code": return <pre tabIndex={0} aria-label="Code" {...common}><code><Spans spans={[{ t: block.code }]} query={query} /></code></pre>;
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      // Room for the longest number: the page clips what stands left of it (`content-visibility`), and a list may start at 98.
      const digits = block.ordered ? String(Math.max(block.items.length, ...(block.numbers ?? []))).length : undefined;
      return <Tag {...words} style={digits ? { "--digits": digits } : undefined}>{block.items.map((it, i) => <li key={i} value={block.numbers?.[i]}><Run spans={it} query={query} uses={uses?.[i]} notes={notes} team={team} own={own} /></li>)}</Tag>;
    }
    case "table": {
      const table = <section class="tablewrap" tabIndex={0} aria-label="Table" {...common}><table><tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((c, i) => (c.header ? <th scope="col" key={i} dir="auto"><Spans spans={c.spans} query={query} /></th> : <td key={i} dir="auto"><Spans spans={c.spans} query={query} /></td>))}</tr>)}</tbody></table></section>;
      return onTable ? <>{table}<div class="tbl-under"><Button size="sm" icon="copy" onClick={() => onTable(block)}>Copy table</Button></div></> : table;
    }
  }
}

export interface ReflowProps {
  model: ReadingModel;
  title: string;
  query: string;
  fontPx: number;
  lineHeight: number;
  incomplete?: boolean;
  /** The block one of the Labs tools lit, if any. */
  lit?: string | null;
  /** Terms explained: marks the first use of each defined term on a page. */
  terms?: TermIndex | null;
  /** Copy a table as cells: puts a button under each table. */
  onTable?: (b: TableBlock) => void;
  /** Review notes on the page (Labs): the passages with comments, and their markers. */
  notes?: ReviewMarks | null;
  /** Team highlights (Labs): the passages teammates highlighted, and their marks. */
  team?: TeamReading | null;
  /** Study (Labs): the person's excerpts, and their dots. */
  own?: StudyReading | null;
  /** Turn words into a task, event or card (Labs): what came of passages, before their paragraph and over the page. */
  pass?: PassApi | null;
  /** Read to here (Labs): the line to stop at, after its page. */
  stop?: { page: number; line: JSX.Element } | null;
  /** Where your notes quote this PDF (Labs): what stands in the margin of a page, right before it. */
  beside?: (page: number) => ComponentChildren;
}

const Markers = ({ marks, current, onPick }: { marks: readonly NoteMark[]; current: string | null; onPick: ReviewMarks["pick"] }) => (
  <div class="note-side">{marks.map((m) => <Marker key={m.key} mark={m} current={m.key === current} onPick={onPick} />)}</div>
);

const ReflowPage = memo(function ReflowPage({ page, query, isLast, incomplete, lit, terms, onTable, notes, current = null, onPick, team, onTeam, own, onOwn, pass, end }: { own?: ReturnType<StudyReading["page"]>; onOwn?: StudyReading["onPick"]; pass?: PassPage; end?: JSX.Element; team?: ReturnType<TeamReading["page"]>; onTeam?: TeamReading["onPick"]; notes?: ReturnType<ReviewMarks["reading"]>; current?: string | null; onPick?: ReviewMarks["pick"]; page: ReadingModel["pages"][number]; query: string; isLast: boolean; incomplete?: boolean; lit?: string | null; terms?: TermIndex | null; onTable?: (b: TableBlock) => void }) {
  const first = terms?.first(page);
  return (
    <section class="rpage" data-page={page.pageNumber} aria-label={`Page ${page.label}`} style={isLast ? LAST_PAGE : undefined}>
      <div class="pagemark" aria-hidden="true">Page {page.label}</div>
      {notes && notes.top.length > 0 && onPick && <Markers marks={notes.top} current={current} onPick={onPick} />}
      {team && team.top.length > 0 && onTeam && <TeamSpots spots={team.top} onPick={onTeam} />}
      {own && own.top.length > 0 && onOwn && <StudySpots spots={own.top} onPick={onOwn} />}
      {pass?.top}
      {page.pending ? <p class="small pending">{incomplete ? "Text couldn't be prepared for this page." : "Reading this page…"}</p> : page.blocks.map((b) => {
        const marks = notes?.blocks.get(b.id), spots = team?.blocks.get(b.id), kept = own?.blocks.get(b.id), passed = pass?.blocks.get(b.id);
        const block = <BlockView key={b.id} block={b} query={query} lit={b.id === lit} uses={first?.get(b.id)} notes={marks && { marks, current }} team={spots} own={kept} onTable={onTable} />;
        return (marks && onPick) || (spots && onTeam) || (kept && onOwn) || passed ? (
          <Fragment key={b.id}>
            {marks && onPick && <Markers marks={marks} current={current} onPick={onPick} />}
            {spots && onTeam && <TeamSpots spots={spots} onPick={onTeam} />}
            {kept && onOwn && <StudySpots spots={kept} onPick={onOwn} />}
            {passed}
            {block}
          </Fragment>
        ) : block;
      })}
      {pass?.over}
      {end}
    </section>
  );
});

export const Reflow = memo(function Reflow({ model, title, query, fontPx, lineHeight, incomplete, lit = null, terms, onTable, notes, team, own, pass, stop, beside }: ReflowProps) {
  const first = model.pages[0]?.blocks[0];
  const titleBlock = first?.type === "heading" && normalizeText(title) !== "" && normalizeText(first.text) === normalizeText(title) ? first : null;
  const lastIdx = model.pages.length - 1;
  return (
    <article class="reflow" aria-label={`${title}, reading view`} style={{ fontSize: `${fontPx}px`, lineHeight }}>
      <h1 class={titleBlock ? "sr" : "rtitle"} dir="auto">{title}</h1>
      {model.pages.map((page, i) => [
        beside?.(page.pageNumber),
        <ReflowPage key={page.pageNumber} page={page} query={query} isLast={i === lastIdx} incomplete={incomplete} lit={lit && page.blocks.some((b) => b.id === lit) ? lit : null} terms={terms} onTable={onTable}
          notes={notes?.reading(page.pageNumber)} current={notes?.index.page(page.pageNumber).some((m) => m.key === notes.current) ? notes.current : null} onPick={notes?.pick} team={team?.page(page.pageNumber)} onTeam={team?.onPick} own={own?.page(page.pageNumber)} onOwn={own?.onPick} pass={pass?.reading(page.pageNumber)} end={stop?.page === page.pageNumber ? stop.line : undefined} />,
      ])}
    </article>
  );
});

/** The reading line, this many px below the top of the pane: a jump places its target (a page, or a block in it) here,
 *  and the page reported is the section holding it, so a placed target is the page reported in a pane of any height
 *  (from 200 px up nothing depends on the height). It clears the floating toolbar (10 px down, its foot at 48 px) with
 *  room for the eye; the find bar under it ends at 90 px, so a placed search hit's first few px sit under that bar. */
export const READING_LINE = 84;
/** How far below the line a section's top may be and still hold it. `scrollTop` rounds the position a jump writes by up
 *  to half a pixel either way, so a target placed on the line can land 0.5 px under it; 1 px covers that and fractional
 *  layout positions, and is far less than any block, so the section after a placed block never takes the line. */
const LINE_SLACK = 1;
/** The reading line of `pane` in client coordinates, slack included: a section whose top is at or above it holds it. */
export function readingLine(pane: HTMLElement): number {
  return pane.getBoundingClientRect().top + READING_LINE + LINE_SLACK;
}
/** The last page is at least the pane (`cqh` of the reading pane, a size container) less the reading line and the
 *  article's bottom padding (`--reflow-end`, styles.css) tall, so the very end of the scroll leaves its top exactly on
 *  the line: a jump can bring it there, its label clears the toolbar, and no more space follows its text than that. */
const LAST_PAGE = { minHeight: `calc(100cqh - ${READING_LINE}px - var(--reflow-end))` };

const reflowSections = new WeakMap<HTMLElement, HTMLCollectionOf<Element>>();

/** Scroll position -> page number for a scroller that holds `.rpage[data-page]` sections: the section holding the
 *  reading line. Uses a cached live HTMLCollection and binary search for O(log N) layout reads per scroll frame. */
export function reflowPageAt(scroller: HTMLElement): number {
  let sections = reflowSections.get(scroller);
  if (!sections) {
    sections = scroller.getElementsByClassName("rpage");
    reflowSections.set(scroller, sections);
  }
  const len = sections.length;
  if (!len) return 1;
  const line = readingLine(scroller);
  let lo = 0;
  let hi = len - 1;
  let hit = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if ((sections[mid] as HTMLElement).getBoundingClientRect().top <= line) {
      hit = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Number((sections[hit] as HTMLElement).dataset.page) || Number((sections[0] as HTMLElement).dataset.page) || 1;
}

/** Scroll `el` so `target`'s top sits on the reading line. Never `scrollIntoView`: it also scrolls the document root (even
 *  with overflow hidden), which shifts the whole app inside its Mini frame. The first page goes to the very top: its title
 *  is above it, and would stand half under the floating toolbar. */
export function scrollWithin(el: HTMLElement, target: HTMLElement) {
  if (target.matches(".rpage") && target.previousElementSibling?.matches(".rtitle")) { el.scrollTop = 0; return; }
  el.scrollTop = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - READING_LINE;
}

/** Shows which match Find is at: the `nth` one of its block gets `current`, in every mark it is drawn with. */
export function markCurrent(el: HTMLElement, at: { blockId: string; nth: number } | null) {
  for (const old of el.querySelectorAll("mark.hit.current")) old.classList.remove("current");
  if (!at) return;
  let n = -1;
  for (const mark of el.querySelectorAll<HTMLElement>(`[data-block-id="${CSS.escape(at.blockId)}"] mark.hit`)) {
    if (!mark.hasAttribute("data-on")) n++;
    if (n === at.nth) mark.classList.add("current");
  }
}

/** A jump places its block by the first line. A match further down a long paragraph would stay out of sight, so the pane goes
 *  on until the match is a third of the way down it. */
export function bringCurrent(el: HTMLElement, block: HTMLElement) {
  const box = block.querySelector("mark.hit.current")?.getBoundingClientRect(), pane = el.getBoundingClientRect();
  if (box && box.bottom + box.height > pane.bottom) el.scrollTop += box.top - pane.top - pane.height / 3;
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

/** Hold a jump's block (or else its page) on the reading line while the layout settles. Sections not yet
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
    const go = () => { const t = find(); if (held && t) { scrollWithin(el, t); bringCurrent(el, t); } };
    const observer = new ResizeObserver(() => { quiet = 0; go(); });
    const tick = () => { if (++quiet >= QUIET_FRAMES || ++age >= HOLD_MAX_FRAMES) release(); else raf = requestAnimationFrame(tick); };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || !SCROLL_KEYS.has(e.key)) return;
      const target = e.target;
      // A key editing Find or another input is not an instruction to move the reading pane.
      if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      release();
    };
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
