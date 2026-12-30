// A note's Markdown as vnodes: nothing is ever set as HTML, and a link is only a link when its URL passes `safeUrl`.
// Task lines carry their line number, so ticking a box in the preview changes exactly that line of the note.
import { Component, isValidElement, type ComponentChildren, type VNode } from "preact";
import { Checkbox, Icon } from "@mini/kit";
import { appWords } from "@mini/types/itemDiscussion";
import { TASK_LINE, safeUrl } from "./core";
import { INLINE_RE, trimBareLinkTail } from "./inline";
import { footnotesOf, type Footnote, type Footnotes, type Place, placeOfLink } from "./facts/footnotes";
import { FoldMark, foldId } from "./parts/FoldMark";
import type { FoldView } from "./parts/folds";
import { linkedFile } from "./files/model";
import type { NotePicture } from "./pictures/model";
import { citesOf } from "./sources/parse";
import { codeBlocks, type CodeBlock } from "./code/block";
import { CodeCard, type CodeCards } from "./code/CodeCard";
import { ColumnsView } from "./columns/ColumnsView";
import { columnsIn } from "./columns/model";
import { boxAt, formulaAt, isMathCode, startsFormula } from "./rich/read";
import { isDiagram } from "./rich/diagram";
import { BoxView, DiagramView, MathBlock, MathInLine, type ChangeLine } from "./rich/RichViews";
import { QuoteOpen, SourceLine, sourceMarks, type OpenSource, type SourceMarks } from "./sources/QuoteSource";
import { showStain, stainParts, stainPressWords, stainWords, type StainMark } from "./stainMarks";

export interface MarkdownProps {
  text: string;
  /** Tick or untick the task on this 0-based line of `text`. Without it (or with `readOnly`) the boxes are disabled. */
  onToggleTask?: (line: number, checked: boolean) => void;
  /** A `[[Note Title]]` was pressed. */
  onWikiLink?: (title: string) => void;
  /** A `#tag` was pressed (lower-cased, as `extractTags` reports it). */
  onTag?: (tag: string) => void;
  /** Whether a note with this title exists: links to missing notes are shown as such. */
  hasNote?: (title: string) => boolean;
  readOnly?: boolean;
  /** Drawn at the end of the task on this 0-based line: its task on Board (board/useLineTasks.tsx). Keep it the same function between renders. */
  lineEnd?: (line: number) => ComponentChildren;
  /**
   * A link to `url` was pressed. Answer true when it was handled (Kin: opened in Mini's Browser naming the note), and the
   * link does not also open as a plain link. Without it, or answering false, a link opens as it always did.
   */
  onLink?: (url: string) => boolean;
  /**
   * Stain (Labs): values the Agent wrote into Notes from web pages. Each whole copy in the text gets a quiet mark that says
   * where it came from; the text itself is never changed. Without it nothing is marked.
   */
  stain?: readonly StainMark[];
  /**
   * Pictures in notes (Labs): how `![label](Pictures/name.png)` is drawn. `row` reads a line that holds nothing but pictures
   * (null for any other), `block` draws neighbouring ones, `inline` one among words (null when its address is not a picture
   * of this workspace). Without it a picture is shown as its link, as it always was. Keep it the same object between renders.
   */
  pictures?: PictureDraw;
  /** A quote's source was pressed (sources/): open the page or PDF again. Without it a source line is drawn as any other text. */
  onSource?: OpenSource;
  /** The name of an app was pressed where a footnote says which one a fact is from. Without it, its name alone is drawn. */
  onApp?: (place: Place) => void;
  /** Draws a link to an item of an app among other words (teamrecords/); null for one that is drawn as any other. Keep it the same function between renders. */
  mention?: (name: string, item: Place["item"]) => ComponentChildren | null;
  /** A link to a file of this workspace was pressed (files/, Labs). Without it such a link is its words alone, as it always was. */
  onFile?: (path: string) => void;
  /** Code kept from the Editor (code/) is drawn as a card, beside its file. Without it, as the quote it is. Keep it the same object between renders. */
  code?: CodeCards;
  /** Folding the parts of a note (Labs): what is under a folded heading is left out. Keep it the same object between renders. */
  folds?: FoldView;
  /** Draws a table of the note in place of `plain`, the way it is drawn without this (tablecard/). Tables inside a quote stay plain. */
  table?: (t: MarkdownTable) => ComponentChildren;
  /** Draws the words of a to-do that name a teammate (who/). Keep it the same object between renders. */
  names?: (words: string) => ComponentChildren;
  /** The text is a whole note: its first line is the note's title and is drawn as one, also when written without a "#". */
  note?: boolean;
  /**
   * Live windows (Labs): a line that this answers for (not null) is drawn as what it returns, in place of a paragraph. Only
   * a line outside code and lists; the text itself is never changed. Without it every line reads as before.
   */
  block?: (line: string) => ComponentChildren | null;
  /** A part of another note (liveparts/): a line that this answers for is drawn as what it returns, also right under other words. Keep it the same function between renders. */
  part?: (line: string, n: number) => ComponentChildren | null;
  /** A box's kind, or whether it starts closed, was changed on the page (rich/): one line of the note. Without it boxes are only read. Keep it the same function between renders. */
  onChangeLine?: ChangeLine;
}

/** A table of the note: its cells as written and as drawn, and where it stands. */
export interface MarkdownTable {
  /** The same table while the note changes around it: its headings, and which one it is of those with the same headings. */
  key: string;
  /** The 0-based lines of the text it starts and ends on. */
  line: number; last: number;
  /** The last line with words above it: what says what the table is. */
  above: string;
  head: { raw: string; shown: ComponentChildren }[];
  rows: { raw: string; shown: ComponentChildren }[][];
  align: ("left" | "center" | "right" | undefined)[];
  plain: VNode;
}

export interface PictureDraw {
  row: (line: string) => NotePicture[] | null;
  block: (pictures: NotePicture[], line: number | undefined) => ComponentChildren;
  inline: (label: string, url: string) => ComponentChildren | null;
}

type Line = { text: string; n: number };
/** `inLink`: the text sits inside a link, whose press opens the link (a mark there is not pressed on its own). */
type Ctx = Omit<MarkdownProps, "text"> & { /** How many quotes and boxes this is inside of. */ deep?: number; inLink?: boolean; sources?: SourceMarks; foot?: Footnotes | null; /** The code kept in the note, by the line it starts on. */ pieces?: ReadonlyMap<number, CodeBlock>; /** The lines of the whole text as written. */ written?: readonly string[] };

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
/** Quotes inside quotes that are drawn as such; the marks past them are words. A pasted line of thousands of ">" must not stop the page. */
const QUOTES_DEEP = 40;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** A first line longer than this reads as a paragraph, not as a title. */
const TITLE_MAX = 80;

const TAG_TRAIL = /[/-]+$/;
const DIGIT_RE = /\d/;

/**
 * Plain text, with each whole copy of a Stain value marked (./stainMarks.ts); the text is shown exactly as it is. Outside a
 * link a mark is a button (round eighty): a press asks Mini's window to show what Stain kept, focused on that value.
 */
function marked(text: string, c: Ctx): ComponentChildren {
  if (!c.stain?.length || !text) return text;
  const parts = stainParts(text, c.stain);
  if (parts.length === 1 && typeof parts[0] === "string") return text;
  return parts.map((p) => {
    if (typeof p === "string") return p;
    if (c.inLink) {
      const words = stainWords(p.origin);
      return <mark class="md-stain" title={words} aria-description={words} data-stain-origin={p.origin}>{p.text}</mark>;
    }
    // A real button: the keyboard reaches it, and Enter or Space presses it. In a task line it sits in the box's label, so
    // its press is kept from ticking the box.
    const words = stainPressWords(p.origin);
    return (
      <button type="button" class="md-stain" title={words} aria-description={words} data-stain-origin={p.origin}
        onClick={(e) => { e.preventDefault(); showStain(p.value, p.origin); }}>{p.text}</button>
    );
  });
}

/** A link's press: handed to `onLink` first, and kept from opening as a plain link only when that handled it. */
const follow = (url: string, c: Ctx) => (c.onLink ? (e: MouseEvent) => { if (c.onLink?.(url)) e.preventDefault(); } : undefined);

function inline(text: string, c: Ctx): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const i = m.index ?? 0;
    if (i > at) out.push(marked(text.slice(at, i), c));
    at = i + m[0].length;
    if (m[1] !== undefined) { const code = m[2] ?? ""; out.push(<code>{marked(code.trim() || code, c)}</code>); }
    else if (m[3] !== undefined) {
      const title = m[3].trim();
      // Nowhere to go from here (Trash, an earlier version, the words of another link): its words alone, nothing to press.
      if (!c.onWikiLink) { out.push(<span>{(m[4] ?? title).trim()}</span>); continue; }
      const missing = c.hasNote ? !c.hasNote(title) : false;
      out.push(
        <button type="button" class={`md-wiki${missing ? " missing" : ""}`} data-to={title} title={missing ? `Create “${title}”` : `Open “${title}”`} onClick={() => c.onWikiLink?.(title)}>
          {(m[4] ?? title).trim()}
        </button>,
      );
    } else if (m[5] !== undefined) {
      const picture = c.pictures && m[0].startsWith("!") ? c.pictures.inline(m[5], m[6] ?? "") : null;
      if (picture) { out.push(picture); continue; }
      const place = placeOfLink(m[6]);
      if (place && m[5]) {
        const mention = c.mention?.(m[5], place.item);
        if (mention) { out.push(mention); continue; }
        out.push(c.onApp ? <button type="button" class="md-wiki" title={place.item ? `Open ${m[5]} in ${appWords(place.app)}` : `Open ${m[5]}`} onClick={() => c.onApp?.(place)}>{m[5]}</button> : <span>{m[5]}</span>);
        continue;
      }
      const url = safeUrl(m[6]);
      const file = !url && c.onFile && !c.inLink && !m[0].startsWith("!") ? linkedFile(m[6]) : null;
      const label = inline(m[5] || m[6], { ...c, onWikiLink: undefined, inLink: !!url || !!file });
      if (file) { out.push(<button type="button" class="md-wiki md-file" title={`Open ${file} in Files`} onClick={(e) => { e.preventDefault(); c.onFile?.(file); }}><Icon name="file" size={12} />{label}</button>); continue; }
      // A link whose address is not http(s) or mailto is shown as its text, never as something to press.
      out.push(url ? <a href={url} target="_blank" rel="noopener noreferrer" onClick={follow(url, c)}>{label}</a> : <span>{label}</span>);
    } else if (m[7] !== undefined) out.push(<strong>{inline(m[7], c)}</strong>);
    else if (m[8] !== undefined) out.push(<del>{inline(m[8], c)}</del>);
    else if (m[9] !== undefined) out.push(<em>{inline(m[9], c)}</em>);
    else if (m[10] !== undefined) {
      const raw = trimBareLinkTail(m[10]);
      const tail = m[10].slice(raw.length);
      const url = safeUrl(raw);
      out.push(url ? <a href={url} target="_blank" rel="noopener noreferrer" onClick={follow(url, c)}>{marked(raw, { ...c, inLink: true })}</a> : marked(raw, c));
      if (tail) out.push(marked(tail, c));
    } else if (m[12] !== undefined) {
      const tag = m[12].replace(TAG_TRAIL, "");
      if (m[11]) out.push(m[11]);
      if (!c.onTag) out.push(<span class="md-tag">#{tag}</span>);
      else out.push(<button type="button" class="md-tag" title={`Show notes tagged #${tag.toLowerCase()}`} onClick={() => c.onTag?.(tag.toLowerCase())}>#{tag}</button>);
      if (tag.length < m[12].length) out.push(m[12].slice(tag.length));
    } else if (m[13] !== undefined) out.push(<strong>{inline(m[13], c)}</strong>);
    else if (m[14] !== undefined) out.push(<em>{inline(m[14], c)}</em>);
    else if (m[15] !== undefined) {
      const note = c.foot?.of.get(m[15]);
      out.push(note ? <FootMark note={note} still={c.inLink === true} /> : m[0]);
    } else if (m[16] !== undefined) out.push(<MathInLine tex={m[16]} written={m[0]} />);
  }
  if (at < text.length) out.push(marked(text.slice(at), c));
  return out;
}

/** The words of one line, a to-do's say, with their links and marks, and none of what the start of a line can mean. */
export const MarkdownLine = ({ text, ...c }: MarkdownProps) => <>{inline(text, c)}</>;

/** A ticked task's words, for the line through them: it ends with the words and never runs on over the space beside a tag's pill. */
function doneWords(kids: ComponentChildren[]): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  let run: ComponentChildren[] = [];
  const end = () => {
    let before = "", after = "";
    while (typeof run[0] === "string") { const words = run[0].trimStart(); before += run[0].slice(0, run[0].length - words.length); if (words) { run[0] = words; break; } run.shift(); }
    for (let last = run.at(-1); typeof last === "string"; last = run.at(-1)) { const words = last.trimEnd(); after = last.slice(words.length) + after; if (words) { run[run.length - 1] = words; break; } run.pop(); }
    if (before) out.push(before);
    if (run.length) out.push(<span class="md-done-words">{run}</span>);
    if (after) out.push(after);
    run = [];
  };
  for (const kid of kids) {
    if (isValidElement(kid) && (kid.props as { class?: string }).class === "md-tag") { end(); out.push(kid); } else run.push(kid);
  }
  end();
  return out;
}

const cells = (row: string): string[] => row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((s) => s.trim().replace(/\\\|/g, "|"));
const alignOf = (rule: string): "left" | "center" | "right" | undefined => {
  const r = rule.trim();
  return r.startsWith(":") && r.endsWith(":") ? "center" : r.endsWith(":") ? "right" : r.startsWith(":") ? "left" : undefined;
};
const isTableStart = (lines: Line[], i: number) => lines[i].text.includes("|") && lines[i + 1] !== undefined && lines[i + 1].text.includes("-") && TABLE_RULE.test(lines[i + 1].text) && cells(lines[i + 1].text).length === cells(lines[i].text).length;
const startsBlock = (lines: Line[], i: number) => { const t = lines[i].text; return FENCE.test(t) || HEADING.test(t) || RULE.test(t) || QUOTE.test(t) || ITEM.test(t) || isTableStart(lines, i) || (startsFormula(t) && !!formulaAt((k) => lines[k]?.text, i)); };

/** A press goes to the words at the end and back again; resting on it shows them. `still`: inside a link, whose press is the link's. */
function FootMark({ note, still }: { note: Footnote; still: boolean }) {
  const words = withoutMarks(note.text);
  if (still) return <sup class="md-foot-mark" title={words}>{note.no}</sup>;
  return (
    <sup class="md-foot-mark">
      <button type="button" title={words} aria-label={`Where this comes from: ${words}`} data-foot={note.name} onClick={(e) => { e.preventDefault(); goFoot(e.currentTarget, `[data-foot-line="${note.name}"]`); }}>{note.no}</button>
    </sup>
  );
}
const withoutMarks = (text: string) => text.replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, "$1");
/** The other end of a footnote in the same preview gets the keyboard, and with it comes into sight. */
function goFoot(from: HTMLElement, to: string) { from.closest(".md")?.querySelector<HTMLElement>(to)?.focus(); }

/** What the footnotes say, at the end of the note and in the order the text comes to them. */
function FootNotes({ foot, c }: { foot: Footnotes; c: Ctx }) {
  return (
    <section class="md-foot" aria-label="Where this comes from">
      <ol>
        {foot.list.map((f) => (
          <li key={f.name} data-block-line={f.line} data-foot-line={f.name} tabIndex={-1}>
            <span class="md-marker" aria-hidden="true">{f.no}</span>
            <span>{inline(f.text, { ...c, foot: null })} <button type="button" class="md-wiki" title="Back to the text" aria-label={`Back to ${f.no} in the text`} onClick={(e) => goFoot(e.currentTarget, `[data-foot="${f.name}"]`)}>Back</button></span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** "rtl" for text that starts in Arabic, Hebrew or a script like them: `dir="auto"` passes over parts that say their own direction, as the cells of a table do. */
const sideOf = (text: string): "rtl" | undefined => (/^[^\p{L}]*[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/u.test(text) ? "rtl" : undefined);

function blocks(lines: Line[], c: Ctx): ComponentChildren[] {
  const out: ComponentChildren[] = [], tables = new Map<string, number>();
  let i = 0;
  const pictures = (at: number) => c.pictures?.row(lines[at]?.text ?? "") ?? null;
  const part = (at: number) => { const l = lines[at]; return l && c.part ? c.part(l.text, l.n) : null; };
  const starts = (at: number) => startsBlock(lines, at) || !!pictures(at) || part(at) !== null;
  if (c.note) {
    i = Math.max(0, lines.findIndex((l) => l.text.trim()));
    // Pictures at the top stand over the title, which is the first line with words (core.ts `titleSpan`).
    for (let top = pictures(i); top; top = pictures(i)) {
      const at = lines[i]?.n, all: NotePicture[] = [];
      for (let more: NotePicture[] | null = top; more; more = pictures(i)) { all.push(...more); i++; }
      out.push(c.pictures?.block(all, at));
      while (lines[i] && !lines[i]?.text.trim()) i++;
    }
    const first = lines[i];
    if (first?.text.trim() && first.text.trim().length <= TITLE_MAX && !starts(i)) { out.push(<h1 dir="auto" data-block-line={first.n}>{inline(first.text.trim(), c)}</h1>); i++; }
  }
  while (i < lines.length) {
    const { text } = lines[i];
    if (!text.trim()) { i++; continue; }

    const fence = text.match(FENCE);
    if (fence) {
      const at = lines[i]?.n;
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const close = lines[i].text.match(FENCE);
        if (close && close[1][0] === fence[1][0] && close[1].length >= fence[1].length && !close[2].trim()) { i++; break; }
        body.push(lines[i].text); i++;
      }
      const lang = fence[2].trim().split(/\s+/)[0];
      if (isDiagram(lang)) { out.push(<DiagramView source={body.join("\n")} line={at} />); continue; }
      if (isMathCode(lang)) { out.push(<MathBlock tex={body.join("\n")} line={at} />); continue; }
      out.push(<pre class="md-code" data-lang={lang || undefined} data-block-line={at} tabIndex={0} aria-label={lang ? `Code, ${lang}` : "Code"}><code>{body.join("\n")}</code></pre>);
      continue;
    }

    const formula = startsFormula(text) ? formulaAt((k) => lines[k]?.text, i) : null;
    if (formula) { out.push(<MathBlock tex={formula.tex} line={lines[i]?.n} />); i = formula.to; continue; }

    const h = text.match(HEADING);
    if (h) {
      const level = h[1].length;
      // The note line it came from, so a place kept at this heading (place.ts) can be scrolled back to in the preview.
      const n = lines[i].n;
      const fold = c.note ? c.folds?.at(n) : undefined, kids = inline(h[2], c);
      const H = `h${level}` as "h1";
      out.push(<H dir="auto" data-line={n} data-block-line={n} aria-labelledby={fold && foldId(n)}>{fold && c.folds ? <FoldMark line={n} fold={fold} view={c.folds}>{kids}</FoldMark> : kids}</H>);
      if (fold?.folded) while ((lines[i + 1]?.n ?? fold.end) < fold.end) i++;
      i++; continue;
    }

    if (RULE.test(text)) { out.push(<hr data-block-line={lines[i]?.n} />); i++; continue; }

    if (QUOTE.test(text) && (c.deep ?? 0) < QUOTES_DEEP) {
      const deep = (c.deep ?? 0) + 1;
      const inner: Line[] = [];
      const at = lines[i]?.n, piece = c.code && at !== undefined ? c.pieces?.get(at) : undefined;
      if (piece && c.code) { out.push(<CodeCard block={piece} cards={c.code} />); while ((lines[i]?.n ?? Infinity) <= piece.to) i++; continue; }
      const box = boxAt((k) => lines[k]?.text, i);
      if (box) {
        const inside = lines.slice(i + 1, box.to).map((l, k) => ({ text: box.body[k] ?? "", n: l.n })), filled = inside.some((l) => l.text.trim());
        if (box.head.look === "columns") {
          const say = (l: Line | undefined) => ({ n: l?.n, text: l ? c.written?.[l.n] ?? "" : "" });
          out.push(<ColumnsView head={box.head} title={box.head.title ? inline(box.head.title, c) : null} first={say(lines[i])} last={say(lines[box.to - 1])} onChange={c.readOnly ? undefined : c.onChangeLine}
            columns={columnsIn(box.body).map((k) => { const own = inside.slice(k.from, k.to); return { filled: own.some((l) => l.text.trim()), drawn: blocks(own, { ...c, deep, note: false, table: undefined, lineEnd: undefined }) }; })} />);
          i = box.to;
          continue;
        }
        out.push(
          <BoxView head={box.head} title={box.head.title ? inline(box.head.title, { ...c, inLink: box.head.fold !== "" ? true : c.inLink, ...(box.head.fold ? { onWikiLink: undefined, onTag: undefined } : {}) }) : null} filled={filled} line={at} written={at === undefined ? "" : c.written?.[at] ?? ""} onChange={c.readOnly ? undefined : c.onChangeLine}>
            {filled && blocks(inside, { ...c, deep, note: false, table: undefined, lineEnd: undefined })}
          </BoxView>,
        );
        i = box.to;
        continue;
      }
      while (i < lines.length && QUOTE.test(lines[i].text)) { inner.push({ text: lines[i].text.match(QUOTE)![1], n: lines[i].n }); i++; }
      // Tasks inside a quote are shown, but the line they came from starts with `>`, so they are not tickable here.
      const own = c.onSource && at !== undefined ? c.sources?.quotes.get(at) : undefined;
      out.push(<blockquote dir={sideOf(inner[0]?.text ?? "")} class={own && "md-quote-from"} data-block-line={at}>{blocks(inner, { ...c, deep, readOnly: true, note: false, table: undefined, lineEnd: undefined })}{own && c.onSource && <QuoteOpen {...own} onOpen={c.onSource} />}</blockquote>);
      continue;
    }

    if (isTableStart(lines, i)) {
      const names = cells(text), from = lines[i]?.n ?? 0;
      const align = cells(lines[i + 1].text).map(alignOf);
      i += 2;
      const body: string[][] = [];
      while (i < lines.length && lines[i].text.trim() && lines[i].text.includes("|")) { body.push(cells(lines[i].text)); i++; }
      const draw = (raw: string) => ({ raw, shown: inline(raw, c) });
      const head = names.map(draw), rows = body.map((r) => names.map((_, k) => draw(r[k] ?? "")));
      const plain = (
        <div class="md-table" dir={sideOf(names.join(" "))} role="region" aria-label="Table" tabIndex={0} data-block-line={from}>
          <table>
            <thead><tr>{head.map((h2, k) => <th scope="col" dir="auto" style={align[k] ? { textAlign: align[k] } : undefined}>{h2.shown}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr>{r.map((d, k) => <td dir="auto" style={align[k] ? { textAlign: align[k] } : undefined}>{d.shown}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      if (c.table) {
        let up = i - body.length - 3;
        while (up >= 0 && !lines[up]?.text.trim()) up--;
        const same = names.join("|"), nth = tables.get(same) ?? 0;
        tables.set(same, nth + 1);
        out.push(c.table({ key: `${same}#${nth}`, line: from, last: lines[i - 1]?.n ?? from, above: lines[up]?.text ?? "", head, rows, align, plain }));
      } else out.push(plain);
      continue;
    }

    if (ITEM.test(text)) {
      const items: ComponentChildren[] = [];
      // Numbers share one column as wide as the longest of the list, so the text after "9." and "10." starts at one edge.
      let digits = 1;
      for (let k = i; ; k++) { const mark = lines[k]?.text.match(ITEM)?.[2]; if (!mark) break; digits = Math.max(digits, mark.length - 1); }
      while (i < lines.length && ITEM.test(lines[i].text)) {
        const line = lines[i];
        const m = line.text.match(ITEM)!;
        const depth = Math.min(6, Math.floor(m[1].replace(/\t/g, "  ").length / 2));
        const task = line.text.match(TASK_LINE);
        const style = depth ? { marginInlineStart: `${depth * 1.4}em` } : undefined;
        if (task) {
          const done = task[2] !== " ";
          const body = task[3].slice(1).trim();
          const kids = c.names ? inline(body, c).map((k) => (typeof k === "string" ? c.names?.(k) : k)) : inline(body, c);
          items.push(
            <li dir="auto" class={`md-task${done ? " done" : ""}`} style={style} data-line={line.n} data-block-line={line.n}>
              <Checkbox checked={done} disabled={c.readOnly || !c.onToggleTask} onChange={(v) => c.onToggleTask?.(line.n, v)} label={<span class="md-task-text">{body ? (done ? doneWords(kids) : kids) : <span class="md-faint">Empty task</span>}</span>} />
              {body && c.lineEnd?.(line.n)}
            </li>,
          );
        } else {
          const ordered = DIGIT_RE.test(m[2]);
          items.push(<li dir="auto" style={style} data-block-line={line.n}><span class="md-marker" aria-hidden="true" style={ordered && digits > 1 ? { minWidth: `calc(${digits}ch + .35em)` } : undefined}>{ordered ? m[2].replace(")", ".") : "•"}</span><span>{inline(m[3], c)}</span></li>);
        }
        i++;
      }
      out.push(<ul class="md-list">{items}</ul>);
      continue;
    }

    const top = pictures(i);
    if (top) {
      const at = lines[i]?.n, all: NotePicture[] = [];
      for (let more: NotePicture[] | null = top; more; more = pictures(i)) { all.push(...more); i++; }
      out.push(c.pictures?.block(all, at));
      continue;
    }

    const shown = part(i);
    if (shown !== null) { out.push(<div class="md-block" data-block-line={lines[i]?.n}>{shown}</div>); i++; continue; }

    const own = c.block?.(lines[i]?.text ?? "");
    if (own != null) { out.push(<div class="md-block" data-block-line={lines[i]?.n}>{own}</div>); i++; continue; }

    const para: ComponentChildren[] = [];
    const at = lines[i]?.n;
    while (i < lines.length && lines[i].text.trim() && (para.length === 0 || !starts(i))) {
      if (para.length) para.push(<br />);
      const cite = c.sources?.lines.get(lines[i]?.n ?? -1);
      if (cite && c.onSource) para.push(<SourceLine cite={cite} onOpen={c.onSource} words={(t) => marked(t, c)} />);
      else para.push(...inline(lines[i].text.trim(), c));
      i++;
    }
    out.push(<p dir="auto" data-block-line={at}>{para}</p>);
  }
  return out;
}

/** The rendered note. Memoized so unrelated renders skip re-parsing. Lines are numbered from 0 matching `toggleTaskLine`. */
export class Markdown extends Component<MarkdownProps> {
  shouldComponentUpdate(next: MarkdownProps) {
    const p = this.props;
    return (
      next.text !== p.text ||
      next.onToggleTask !== p.onToggleTask ||
      next.onWikiLink !== p.onWikiLink ||
      next.onTag !== p.onTag ||
      next.hasNote !== p.hasNote ||
      next.readOnly !== p.readOnly ||
      next.lineEnd !== p.lineEnd ||
      next.onLink !== p.onLink ||
      next.onSource !== p.onSource ||
      next.onApp !== p.onApp ||
      next.onFile !== p.onFile ||
      next.code !== p.code ||
      next.stain !== p.stain ||
      next.table !== p.table ||
      next.pictures !== p.pictures ||
      next.folds !== p.folds ||
      next.names !== p.names ||
      next.note !== p.note ||
      next.block !== p.block ||
      next.part !== p.part ||
      next.onChangeLine !== p.onChangeLine
    );
  }
  render({ text, ...c }: MarkdownProps) {
    const lines = text.split("\n").map((t, n) => ({ text: t.endsWith("\r") ? t.slice(0, -1) : t, n }));
    const pieces = c.code && new Map(codeBlocks(text).map((b) => [b.from, b]));
    const foot = text.includes("[^") ? footnotesOf(lines.map((l) => l.text)) : null;
    const ctx: Ctx = { ...c, pieces, written: lines.map((l) => l.text), ...(c.onSource ? { sources: sourceMarks(citesOf(text)) } : {}), foot };
    const out = blocks(foot ? lines.filter((l) => !foot.lines.has(l.n)) : lines, ctx);
    if (foot) out.push(<FootNotes foot={foot} c={ctx} />);
    return <div class="md">{out.length ? out : <p class="md-faint">Nothing to preview yet.</p>}</div>;
  }
}
