// Safe GitHub-flavoured Markdown for model text: paragraphs, headings, nested and task lists, tables, quotes, rules,
// code blocks, inline code, bold, italics, strikethrough, links, footnotes, simple maths, and the <sub>, <sup> and <kbd> tags.
// Builds vnodes directly (never innerHTML), so model output cannot inject markup.
import { Icon, IconSwapButton, SvgIcon } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { Fragment } from "preact";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ENV_FENCE, parseEnvProposal } from "@mini/types/projectEnv";
import { CHART_FENCE, readChart } from "../core/pieces/chart";
import { AnswerLink } from "./AnswerLink";
import { EnvironmentCard } from "./EnvironmentCard";
import { copyText } from "./copy";
import { CodeCallOpen } from "./copyCall";
import { addressFileLink, codeFileLink, textFileLinks } from "./FileRefLink";
import { addressItemLink, textItemLinks } from "./ItemRefLink";
import { looksLikeMath, mathNodes } from "./mathText";
import { ChartComing, ChartPiece } from "./pieces/ChartPiece";
import { TablePiece } from "./pieces/TablePiece";
import { CodeToTerminal } from "./toTerminal";

const SAFE_URL = /^(https?:|mailto:)/i;
const WEB_URL = /^https?:/i;
const WORD = /[A-Za-z0-9]/;
const INLINE_HINT = /[`*_~[\\$]|https?:\/\/|<(?:br|su[bp]|kbd)/i;
/** A link's address: one pair of round brackets inside it is part of it (`…/Tide_(water)`), and a title may follow it. */
const DEST = "[^()\\s]*(?:\\([^()\\s]*\\)[^()\\s]*)*";
const TITLE = "(?:[ \\t]+(?:\"[^\"\\n]*\"|'[^'\\n]*'))?";
const INLINE_PATTERN = [
  "(`[^`\\n]+`)", // 1 code
  "(\\*\\*\\*[^*\\s](?:[^*\\n]*[^*\\s])?\\*\\*\\*)", // 2 bold and italic
  "(\\*\\*(?!\\s)(?:[^*\\n]|\\*(?!\\*))+\\*\\*|__[^_\\s](?:[^_\\n]*[^_\\s])?__)", // 3 bold, which may hold *italic*
  `(!?\\[(?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\])*\\]\\(${DEST}${TITLE}\\))`, // 4 link or picture
  "(https?:\\/\\/(?:[^\\s()<>\"']|\\([^\\s()<>\"']*\\))*(?:[^\\s()<>\"'.,;:!?]|\\([^\\s()<>\"']*\\)))", // 5 bare address
  "(\\*[^*\\s](?:[^*\\n]*[^*\\s])?\\*|_[^_\\s](?:[^_\\n]*[^_\\s])?_)", // 6 italic: no space just inside the marks
  "(~~[^~\\n]+~~)", // 7 struck out
  "(\\\\\\((?:[^\\n\\\\]|\\\\(?!\\)))+\\\\\\)|\\\\\\[(?:[^\\n\\\\]|\\\\(?!\\]))+\\\\\\]|\\$\\$[^$\\n]+\\$\\$|\\$(?![\\s$])[^$\\n`]*[^$\\s`]\\$(?![\\w$]))", // 8 maths
  "(<sub>[^<\\n]+<\\/sub>|<sup>[^<\\n]+<\\/sup>|<kbd>[^<\\n]+<\\/kbd>)", // 9 lowered, raised, a key
  "(\\[\\^[^\\]\\s]+\\])", // 10 footnote
  "(\\\\[\\\\`*_{}\\[\\]()#+.!~|<>$-])", // 11 a mark written to be read as itself: \\*
  "(<br\\s*\\/?>\\n?)", // 12 line break
].join("|");
const LINK_PARTS = new RegExp(`^!?\\[(.*)\\]\\((${DEST})${TITLE}\\)$`);
const INLINE_RE_POOL = [
  new RegExp(INLINE_PATTERN, "gi"),
  new RegExp(INLINE_PATTERN, "gi"),
  new RegExp(INLINE_PATTERN, "gi"),
  new RegExp(INLINE_PATTERN, "gi"),
];

/** The maths between its marks (`$`, `$$`, `\\(`, `\\[`), or undefined when it is money, a shell name or beyond simple maths. */
function mathOf(t: string): ComponentChildren[] | undefined {
  const width = t[0] === "\\" || t.startsWith("$$") ? 2 : 1;
  const body = t.slice(width, -width).trim();
  return width === 2 || looksLikeMath(body) ? mathNodes(body) : undefined;
}

// ---------------------------------------------------------------- footnotes

const NOTE_LINE = /^\s{0,3}\[\^([^\]\s]+)\]:\s*(.*)$/;
const MEANING = /^ {0,3}:\s+(?=\S)/;
type Notes = ReadonlyMap<string, { n: number; text: string }>;
const NO_NOTES: Notes = new Map();
/** The footnotes of the answer being read now: set by `Block` for the length of its parse, which is synchronous. */
let notesNow: Notes = NO_NOTES;

/** The answer's footnotes, numbered in the order they are first pointed at. Only a label with a note, or a plain number, is one. */
function notesOf(text: string): Notes {
  if (!text.includes("[^")) return NO_NOTES;
  const said = new Map<string, string>();
  let fence = "";
  const prose: string[] = [];
  for (const line of text.split("\n")) {
    if (fence) { if (closes(line, fence)) fence = ""; continue; }
    fence = FENCE.exec(line)?.[1] ?? "";
    if (fence) continue;
    const m = NOTE_LINE.exec(line);
    if (m) said.set(m[1], plainWords(m[2]));
    else prose.push(line);
  }
  const out = new Map<string, { n: number; text: string }>();
  const add = (label: string) => { if (!out.has(label) && (said.has(label) || /^\d{1,3}$/.test(label))) out.set(label, { n: out.size + 1, text: said.get(label) ?? "" }); };
  for (const m of prose.join("\n").replace(/`[^`\n]*`/g, "").matchAll(/\[\^([^\]\s]+)\]/g)) add(m[1]);
  for (const label of said.keys()) add(label);
  return out;
}
const plainWords = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "");
const noteNumber = (label: string) => notesNow.get(label);

/**
 * How an answer's own words are drawn, when whoever shows it marks some of them (a helper's figures, agents/HelperStory.tsx):
 * given a piece of plain text, or what stood in code marks, it gives back what to draw, or undefined for the usual. Set by
 * `Block` for the length of its parse, like `notesNow`; never inside a link, which holds no other control.
 */
export type MarkWords = (text: string, kind: "text" | "code") => ComponentChildren | undefined;
let wordsNow: MarkWords | undefined;
/**
 * Someone else's answer, read here (team/TeamChats.tsx): its words never offer to act on this device, so no file of this
 * computer is linked, no environment card is drawn, and code has Copy but neither Terminal nor the command bar.
 */
let inertNow = false;
/** The block is the one still being written. Set like the ones above. */
let liveNow = false;
/** Inside a link's own words: no marks and no file links there, since a link holds no other control. */
let inLink = false;
// Files named with a line (`src/a.ts:12`) open in the Editor (FileRefLink.tsx), where nothing above has marked those words.
const said = (text: string): ComponentChildren => (inLink ? text : wordsNow?.(text, "text") ?? (inertNow ? undefined : textItemLinks(text, files) ?? textFileLinks(text)) ?? text);
const files = (text: string): ComponentChildren => textFileLinks(text) ?? text;
const saidCode = (text: string): ComponentChildren => (inLink ? text : wordsNow?.(text, "code") ?? (inertNow ? undefined : codeFileLink(text)) ?? text);
function unmarked<T>(read: () => T): T {
  const was = inLink;
  inLink = true;
  try { return read(); } finally { inLink = was; }
}

function inline(text: string, key = 0, depth = 0): ComponentChildren[] {
  if (!text) return [];
  if (!INLINE_HINT.test(text)) return [said(text)];
  const out: ComponentChildren[] = [];
  const re = INLINE_RE_POOL[depth] ?? new RegExp(INLINE_PATTERN, "gi");
  re.lastIndex = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = key;
  const nest = (s: string) => (depth < 3 ? inline(s, 0, depth + 1) : s);
  while ((m = re.exec(text))) {
    const t = m[0];
    // snake_case_names and 2*3*4 are not emphasis: a pair counts only when it stands apart from the words around it.
    if ((m[3] || m[6]) && !t.startsWith("**")) {
      const before = WORD.test(text[m.index - 1] ?? "");
      const after = WORD.test(text[m.index + t.length] ?? "");
      if (t[0] === "_" ? before || after : before && after) { re.lastIndex = m.index + 1; continue; }
    }
    const maths = m[8] ? mathOf(t) : undefined;
    const note = m[10] ? noteNumber(t.slice(2, -1)) : undefined;
    if ((m[8] && !maths) || (m[10] && note === undefined)) { re.lastIndex = m.index + 1; continue; }
    if (m.index > last) out.push(said(text.slice(last, m.index)));
    if (m[1]) out.push(<code key={k++} class="md-code">{saidCode(t.slice(1, -1))}</code>);
    else if (m[2]) out.push(<strong key={k++}><em>{nest(t.slice(3, -3))}</em></strong>);
    else if (m[3]) out.push(<strong key={k++}>{nest(t.slice(2, -2))}</strong>);
    else if (m[4]) {
      const [, words = "", href = ""] = LINK_PARTS.exec(t) ?? [];
      // A picture is named and linked, never loaded: loading it would tell its site that the answer was read.
      const label = words || (t[0] === "!" ? "Picture" : href);
      // Bold or code inside the words is shown as such; an address in them stays plain, so no link sits in a link.
      const shown = /[`*~\\]/.test(label) && !/https?:|\]\(/i.test(label) ? unmarked(() => nest(label)) : label;
      const plain = typeof shown === "string" ? label : label.replace(/[`*~\\]/g, "");
      out.push(!SAFE_URL.test(href) ? <Fragment key={k++}>{(!inLink && !inertNow && (addressItemLink(href, shown) ?? addressFileLink(href, shown))) || shown}</Fragment> : WEB_URL.test(href)
        ? <AnswerLink key={k++} href={href} title={plain}>{shown}</AnswerLink>
        : <a key={k++} href={href} target="_blank" rel="noopener noreferrer">{shown}</a>);
    } else if (m[5]) out.push(<AnswerLink key={k++} href={t}>{t}</AnswerLink>);
    else if (m[6]) out.push(<em key={k++}>{nest(t.slice(1, -1))}</em>);
    else if (m[7]) out.push(<del key={k++}>{nest(t.slice(2, -2))}</del>);
    else if (m[8]) out.push(<span key={k++} class="md-math">{maths}</span>);
    else if (m[9]) {
      const Tag = t.slice(1, 4).toLowerCase() as "sub" | "sup" | "kbd";
      out.push(<Tag key={k++} class={Tag === "kbd" ? "md-kbd" : undefined}>{t.slice(5, -6)}</Tag>);
    } else if (m[10]) out.push(<sup key={k++} class="md-note-ref" title={note!.text || undefined}>{note!.n}</sup>);
    else if (m[11]) out.push(t[1]);
    else if (m[12]) out.push(<br key={k++} />);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(said(text.slice(last)));
  return out;
}

// ---------------------------------------------------------------- block patterns

/** The line that opens a code block: three or more backticks or tildes, then the language. */
const FENCE = /^(`{3,}|~{3,})([^`]*)$/;
/** True for the line that closes a block opened with `mark`: the same character, at least as many, and nothing else. */
const closes = (line: string, mark: string) => line.startsWith(mark) && !line.replace(/\s+$/, "").slice(mark.length).split("").some((c) => c !== mark[0]);
const HEADING = /^(#{1,6})\s+(.*)$/;
const LIST = /^(\s*)([-*•+]|\d+[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const TABLE_ALIGN = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const MAX_DEPTH = 4;

const indentOf = (ws: string) => ws.replace(/\t/g, "    ").length;
const lineIndent = (line: string) => indentOf(/^\s*/.exec(line)![0]);
/** The line without its first `n` columns of space (fewer when it has fewer). */
const dedent = (line: string, n: number) => {
  const s = line.replace(/^\s*/, (ws) => ws.replace(/\t/g, "    "));
  return s.slice(Math.min(n, lineIndent(s)));
};
const canContinueList = (line: string) => LIST.test(line) || /^\s{2,}\S/.test(line);

/** The cells of a table row: split on `|`, but not inside inline code or after a backslash. */
function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = "";
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "`") {
      code = !code;
      cur += ch;
    } else if (ch === "|" && !code) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

type Align = "left" | "center" | "right" | undefined;

function tableAt(lines: string[], i: number): { aligns: Align[]; head: string[] } | undefined {
  const head = lines[i];
  const sep = lines[i + 1];
  if (!head || sep === undefined || !head.includes("|") || !sep.includes("-") || !TABLE_ALIGN.test(sep)) return undefined;
  if (!sep.includes("|") && !/^\s*:?-+:?\s*$/.test(sep)) return undefined;
  const h = cells(head);
  const a = cells(sep);
  if (h.length !== a.length || !sep.includes("|")) return undefined;
  return { head: h, aligns: a.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : undefined)) };
}

const startsBlock = (lines: string[], i: number) =>
  FENCE.test(lines[i]) || HEADING.test(lines[i]) || LIST.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]) || NOTE_LINE.test(lines[i]) || MATH_OPEN.test(lines[i]) || !!tableAt(lines, i);

/** The line that opens maths on lines of its own. */
const MATH_OPEN = /^\s{0,3}(?:\$\$|\\\[|\\begin\{(?:align|equation|gather|multline|eqnarray|alignat|flalign)\*?\})/;
/** Maths on its own lines from line `i`: everything up to the closing mark. Undefined while that has not come, or when it is not simple maths. */
function mathBlockAt(lines: string[], i: number): { nodes: ComponentChildren[]; next: number } | undefined {
  const first = lines[i].trim();
  // `\begin{align}` on its own needs no marks around it: the whole of it is the maths.
  const env = /^\\begin(\{[a-z]+\*?\})/.exec(first)?.[1];
  const end = env ? `\\end${env}` : first.startsWith("$$") ? "$$" : "\\]";
  const body: string[] = [];
  for (let j = i; j < lines.length && lines[j].trim(); j++) {
    const line = j === i && !env ? first.slice(2) : lines[j].trimEnd();
    if (!line.endsWith(end)) { body.push(line); continue; }
    const nodes = mathNodes([...body, env ? line : line.slice(0, -2)].map((x) => x.trim()).filter(Boolean).join(" "), true);
    return nodes && { nodes, next: j + 1 };
  }
  return undefined;
}

// ---------------------------------------------------------------- table cells

const CELL_BREAK = /`[^`\n]+`|<br\s*\/?>/gi;

/**
 * A table cell: inline Markdown, plus `<br>` as a line break and lines that start with a list marker as a short list.
 * A cell with no break is read exactly as `inline` reads it, so a lone "- n/a" stays text. No other HTML is parsed.
 */
function cellContent(text: string): ComponentChildren[] {
  if (!/<br/i.test(text)) return inline(text);
  const segments: string[] = [];
  let from = 0;
  for (const m of text.matchAll(CELL_BREAK)) {
    if (m[0][0] === "`") continue; // a break written inside code stays as typed
    segments.push(text.slice(from, m.index));
    from = m.index + m[0].length;
  }
  if (!segments.length) return inline(text);
  segments.push(text.slice(from));
  const lines = segments.map((x) => x.trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();

  const out: ComponentChildren[] = [];
  let run: { ordered: boolean; first: number; items: string[] } | undefined;
  let afterText = false;
  let k = 0;
  const endRun = () => {
    if (!run) return;
    const items = run.items.map((t, n) => <li key={n}>{inline(t)}</li>);
    out.push(run.ordered
      ? <ol key={k++} class="md-list md-cell-list" start={run.first === 1 ? undefined : run.first}>{items}</ol>
      : <ul key={k++} class="md-list md-cell-list">{items}</ul>);
    run = undefined;
  };
  for (const line of lines) {
    const item = line ? LIST.exec(line) : null;
    if (item) {
      const ordered = /\d/.test(item[2]);
      if (run && run.ordered !== ordered) endRun();
      run ??= { ordered, first: ordered ? Number.parseInt(item[2], 10) : 1, items: [] };
      run.items.push(item[3]);
      afterText = false;
      continue;
    }
    endRun();
    if (afterText) out.push(<br key={k++} />);
    out.push(<Fragment key={k++}>{inline(line)}</Fragment>);
    afterText = true;
  }
  endRun();
  return out;
}

// ---------------------------------------------------------------- lists

interface Item { text: string; task?: boolean; children: ComponentChildren[] }

const taskBox: JSX.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 13, height: 13, marginTop: 3, borderRadius: "var(--r-xs)", border: "1.5px solid var(--muted)", flex: "none" };

/**
 * The lines from `i` that belong to a list item at indent `base`: the ones indented under it, with the blank lines between
 * them, and all of a code block that opens there. They come back without their shared indent, to be read as blocks.
 */
function itemBody(lines: string[], i: number, base: number): { body: string[]; next: number } {
  const taken: string[] = [];
  let pad = Number.POSITIVE_INFINITY;
  while (i < lines.length) {
    let j = i;
    while (j < lines.length && !lines[j].trim()) j++;
    if (j >= lines.length || lineIndent(lines[j]) < base + 2) break;
    while (i < j) taken.push(lines[i++]);
    pad = Math.min(pad, lineIndent(lines[i]));
    const open = FENCE.exec(lines[i].trim());
    taken.push(lines[i++]);
    if (!open) continue;
    while (i < lines.length) {
      const line = lines[i++];
      taken.push(line);
      if (closes(line.trim(), open[1])) break;
    }
  }
  return { body: taken.map((line) => dedent(line, pad)), next: i };
}

/** A list from line `i`: items at its indent, with what is indented under each one (lists, code, more text) inside it. */
function list(lines: string[], start: number, depth: number, key: number): { node: ComponentChildren; next: number } {
  const first = LIST.exec(lines[start])!;
  const base = indentOf(first[1]);
  const ordered = /\d/.test(first[2]);
  const from = ordered ? Number.parseInt(first[2], 10) : 1;
  const items: Item[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // A blank line between items keeps the list (and its numbering) going.
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const nx = j < lines.length ? LIST.exec(lines[j]) : null;
      if (nx && items.length && indentOf(nx[1]) >= base) {
        i = j;
        continue;
      }
      break;
    }
    const m = LIST.exec(line);
    if (m && !RULE.test(line)) {
      // Fewer spaces, or numbers after bullets (or the other way round): another list starts here.
      if (indentOf(m[1]) < base || (items.length && indentOf(m[1]) < base + 2 && /\d/.test(m[2]) !== ordered)) break;
      const t = TASK.exec(m[3]);
      const item: Item = t ? { text: t[2], task: t[1] !== " ", children: [] } : { text: m[3], children: [] };
      items.push(item);
      i++;
      if (depth >= MAX_DEPTH) continue;
      const { body, next } = itemBody(lines, i, base);
      i = next;
      let b = 0;
      while (b < body.length && body[b].trim() && !startsBlock(body, b)) item.text += ` ${body[b++].trim()}`;
      item.children = blocksOf(body.slice(b), depth + 1);
      continue;
    }
    // Deeper than lists nest: the text still belongs to the item above.
    if (items.length && /^\s{2,}\S/.test(line) && !FENCE.test(line.trim())) {
      items[items.length - 1].text += " " + line.trim();
      i++;
      continue;
    }
    break;
  }
  const L = ordered ? "ol" : "ul";
  const node = (
    <L key={key} class="md-list" start={ordered && from !== 1 && Number.isFinite(from) ? from : undefined}>
      {items.map((it, j) =>
        it.task === undefined ? (
          <li key={j}>{inline(it.text)}{it.children}</li>
        ) : (
          <li key={j} class={`md-task${it.task ? " done" : ""}`} >
            <span aria-hidden="true" style={{ ...taskBox, ...(it.task ? { background: "var(--ok-wash)", borderColor: "var(--ok-ink)", color: "var(--ok-ink)" } : {}) }}>{it.task && <Icon name="check" size={9} stroke={2} />}</span>
            <span class="visually-hidden">{it.task ? "Done: " : "To do: "}</span>
            <div class="md-task-body">{inline(it.text)}{it.children}</div>
          </li>
        ),
      )}
    </L>
  );
  return { node, next: i };
}

// ---------------------------------------------------------------- blocks

const badge: JSX.CSSProperties = { fontFamily: "var(--mono)", fontSize: "var(--fs-meta)", color: "var(--term-ink)", opacity: 0.75, pointerEvents: "none", userSelect: "none" };

/**
 * A code block's text. Wider than its column it scrolls sideways: it then takes a Tab stop, so the arrow keys can scroll it
 * (WebKit gives a scroller none by itself). Code that fits takes none. `onWide`: told whether it is wider.
 */
function CodeText({ lang, code, wrapped, onWide }: { lang?: string | undefined; code: string; wrapped: boolean; onWide: (wide: boolean) => void }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const wide = el.scrollWidth > el.clientWidth;
      onWide(wide);
      for (const [name, value] of [["tabindex", "0"], ["role", "region"], ["aria-label", lang ? `${lang} code` : "Code"]] as const) if (wide) el.setAttribute(name, value); else el.removeAttribute(name);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [code, lang, wrapped]);
  return <pre ref={ref} class={`md-pre${wrapped ? " wrapped" : ""}`} data-lang={lang}><code>{code}</code></pre>;
}

/** A line that goes round to the next one. */
const WRAP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16"/><path d="M4 12h13a3 3 0 0 1 0 6h-4"/><path d="m15 16-2 2 2 2"/><path d="M4 18h4"/></svg>';

/** A block of code with its buttons. One with lines too long for the column offers to wrap them, so nothing of it has to be read sideways. */
function CodeBlock({ lang, code, closed, inert }: { lang: string; code: string; /** All of it is here. */ closed: boolean; inert: boolean }) {
  const [wide, setWide] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const block = useRef<HTMLDivElement>(null);
  /** The line at the top of the view when the button was pressed half way down a long block, and how high it stood. */
  const held = useRef<{ line: Range; top: number; thread: HTMLElement }>();
  // The lines above it take more room, or less: the line being read stays where it was.
  useLayoutEffect(() => {
    const was = held.current;
    held.current = undefined;
    if (was) was.thread.scrollTop += was.line.getBoundingClientRect().top - was.top;
  }, [wrapped]);
  const toggle = () => {
    const pre = block.current?.querySelector("pre")?.getBoundingClientRect(), thread = block.current?.closest<HTMLElement>(".ag-scroll");
    const from = thread?.getBoundingClientRect().top ?? 0;
    const line = thread && pre && pre.top < from ? document.caretRangeFromPoint?.(pre.left + 24, from + 40) : null;
    if (thread && line) held.current = { line, top: line.getBoundingClientRect().top, thread };
    setWrapped(!wrapped);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset
    <div ref={block} class="md-pre-wrap" role="group" aria-label={lang ? `${lang.slice(0, 24)} code` : "Code"}>
      <CodeText lang={lang || undefined} code={code} wrapped={wrapped} onWide={setWide} />
      <div class="md-pre-tools">
        {lang && <span class="md-lang" style={badge}>{lang.slice(0, 24)}</span>}
        {(wide || wrapped) && <button type="button" class="ib mini-ib md-wrap" aria-label="Wrap long lines" title={wrapped ? "Long lines are wrapped" : "Wrap long lines"} aria-pressed={wrapped} onClick={toggle}><SvgIcon svg={WRAP_ICON} size={14} /></button>}
        {!inert && <CodeCallOpen code={code} />}
        {closed && !inert && <CodeToTerminal code={code} lang={lang} />}
        <IconSwapButton class="md-copy" icon="copy" activeIcon="check" label={lang ? `Copy ${lang} code` : "Copy code"} activeLabel="Copied" size={14} onClick={() => copyText(code)} />
      </div>
    </div>
  );
}

/** The cells of a table, as written and as drawn. */
const tableCells = (head: readonly string[], rows: readonly (readonly string[])[]) => {
  const cell = (raw: string) => ({ raw, shown: cellContent(raw) });
  return { head: head.map(cell), rows: rows.map((r) => head.map((_, j) => cell(r[j] ?? ""))) };
};

function blocksOf(lines: string[], depth = 0): ComponentChildren[] {
  const blocks: ComponentChildren[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    if (fence) {
      const lang = fence[2].trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !closes(lines[i], fence[1])) body.push(lines[i++]);
      const closed = i < lines.length;
      i++;
      const code = body.join("\n");
      // An environment proposed for a project (Labs): drawn as what it would set, once it is whole. Anything else stays code.
      const proposal = lang === ENV_FENCE && !inertNow ? parseEnvProposal(code) : null;
      if (proposal) { blocks.push(<EnvironmentCard key={k++} proposal={proposal} />); continue; }
      // A chart, drawn from its rows as they come. One that holds none reads as it was written, or as the table it is.
      if (lang.toLowerCase() === CHART_FENCE) {
        const { chart, rows, title } = readChart(code, closed || !liveNow);
        if (chart) { blocks.push(<ChartPiece key={k++} chart={chart} id={code} live={liveNow} inert={inertNow} />); continue; }
        if (liveNow && !closed) { blocks.push(<ChartComing key={k++} title={title} />); continue; }
        if (rows) { blocks.push(<TablePiece key={k++} {...tableCells(rows.head, rows.rows)} aligns={[]} title={title} inert={inertNow} />); continue; }
      }
      blocks.push(<CodeBlock key={k++} lang={lang} code={code} closed={closed} inert={inertNow} />);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      // A reply sits under the page's own headings, so `#` starts at h3. The size classes follow the Markdown level.
      const n = h[1].length;
      const H = `h${Math.min(6, n + 2)}` as "h3" | "h4" | "h5" | "h6";
      blocks.push(<H key={k++} class={`md-h md-h${Math.min(4, n)}`}>{inline(h[2].replace(/\s+#+\s*$/, ""))}</H>);
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push(<hr key={k++} class="md-hr" />);
      i++;
      continue;
    }
    if (QUOTE.test(line) && depth < MAX_DEPTH) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].replace(QUOTE, ""));
      blocks.push(
        <blockquote key={k++} class="md-quote">
          {blocksOf(body, depth + 1)}
        </blockquote>,
      );
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(cells(lines[i++]));
      blocks.push(<TablePiece key={k++} {...tableCells(table.head, rows)} aligns={table.aligns} live={liveNow && i >= lines.length} inert={inertNow} />);
      continue;
    }
    const maths = MATH_OPEN.test(line) ? mathBlockAt(lines, i) : undefined;
    if (maths) {
      blocks.push(<div key={k++} class="md-math md-math-block">{maths.nodes}</div>);
      i = maths.next;
      continue;
    }
    if (NOTE_LINE.test(line)) {
      const rows: ComponentChildren[] = [];
      while (i < lines.length) {
        const m = NOTE_LINE.exec(lines[i]);
        if (!m) break;
        let words = m[2];
        i++;
        while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) words += ` ${lines[i++].trim()}`;
        rows.push(<li key={rows.length} value={noteNumber(m[1])?.n}>{inline(words)}</li>);
        // A blank line between two notes does not end the list of them.
        let j = i;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && NOTE_LINE.test(lines[j])) i = j;
      }
      blocks.push(<ol key={k++} class="md-notes" aria-label="Notes">{rows}</ol>);
      continue;
    }
    if (LIST.test(line)) {
      const l = list(lines, i, depth, k++);
      blocks.push(l.node);
      i = l.next;
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    // "Term" with ": its meaning" on the lines right under it.
    if (MEANING.test(lines[i + 1] ?? "")) {
      const rows: ComponentChildren[] = [];
      while (i < lines.length && lines[i].trim() && MEANING.test(lines[i + 1] ?? "")) {
        rows.push(<dt key={rows.length}>{inline(lines[i++].trim())}</dt>);
        while (i < lines.length && MEANING.test(lines[i])) rows.push(<dd key={rows.length}>{inline(lines[i++].replace(MEANING, ""))}</dd>);
        // A blank line between two terms does not end the list of them.
        let j = i;
        while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && MEANING.test(lines[j + 1] ?? "") && !startsBlock(lines, j)) i = j;
      }
      blocks.push(<dl key={k++} class="md-terms">{rows}</dl>);
      continue;
    }
    const para: string[] = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) para.push(lines[i++]);
    blocks.push(<p key={k++} class="md-p">{inline(para.join("\n"))}</p>);
  }
  return blocks;
}

function splitBlocksFrom(text: string, startOffset: number, startFenced: string, committedPrefix: string[]): { blocks: string[]; nextCommitted: string[]; nextTailStart: number; nextTailFenced: string } {
  const slice = startOffset > 0 ? text.slice(startOffset) : text;
  const normalized = slice.includes("\r") ? slice.replace(/\r\n/g, "\n") : slice;
  const lines = normalized.split("\n");
  // The next line's shape justified the cached cut. An unfinished marker can become a list item as it grows.
  if (startOffset > 0 && (!lines[0].trim() || canContinueList(lines[0]))) {
    return splitBlocksFrom(text, 0, "", []);
  }
  // Track exact line offsets in `text` (only when no \r\n conversion changed indices).
  const canCacheTail = !slice.includes("\r");
  const lineOffsets = canCacheTail ? new Int32Array(lines.length) : null;
  if (lineOffsets) {
    let off = startOffset;
    for (let i = 0; i < lines.length; i++) {
      lineOffsets[i] = off;
      off += lines[i].length + 1;
    }
  }
  const newCommitted: string[] = [];
  let from = 0;
  let fenced = startFenced;
  let lastCommittedStart = startOffset;
  let lastCommittedFenced = startFenced;

  for (let i = 0; i < lines.length; i++) {
    if (fenced) { if (closes(lines[i], fenced)) fenced = ""; }
    else fenced = FENCE.exec(lines[i])?.[1] ?? "";
    if (fenced || lines[i].trim()) continue;
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    if (j >= lines.length || canContinueList(lines[j])) continue;
    const block = lines.slice(from, i).join("\n").replace(/\n+$/, "");
    if (block.trim()) newCommitted.push(block);
    from = j;
    if (lineOffsets) {
      lastCommittedStart = lineOffsets[j];
      lastCommittedFenced = fenced;
    }
    i = j - 1;
  }
  const tail = lines.slice(from).join("\n").replace(/\n+$/, "");
  const allCommitted = committedPrefix.length ? (newCommitted.length ? [...committedPrefix, ...newCommitted] : committedPrefix) : newCommitted;
  const blocks = tail.trim() ? [...allCommitted, tail] : allCommitted.slice();
  return {
    blocks,
    nextCommitted: allCommitted,
    nextTailStart: canCacheTail ? lastCommittedStart : 0,
    nextTailFenced: canCacheTail ? lastCommittedFenced : "",
  };
}

const BLOCK_SPLIT_LRU_MAX = 512;
const blockSplitLru = new Map<string, string[]>();

type StreamSplitEntry = {
  text: string;
  prefix: string;
  committed: string[];
  tailStart: number;
  tailFenced: string;
};
const streamSplitCache: StreamSplitEntry[] = [];
const STREAM_SPLIT_MAX = 4;

/** The text cut into its top-level blocks: a cut falls on a blank line outside a code fence, unless the next line carries on a list
 * item or is indented under one. Each piece reads the same alone as inside the whole, so a finished one never needs parsing again. */
export function splitBlocks(text: string): string[] {
  const hit = blockSplitLru.get(text);
  if (hit) {
    blockSplitLru.delete(text);
    blockSplitLru.set(text, hit);
    return hit;
  }
  // Fast append-only streaming path: check cached pre-sliced prefixes without allocating text.slice(0, tailStart) per frame.
  for (let idx = streamSplitCache.length - 1; idx >= 0; idx--) {
    const c = streamSplitCache[idx];
    if (
      c.tailStart > 0 &&
      text.length >= c.text.length &&
      text.charCodeAt(0) === c.prefix.charCodeAt(0) &&
      text.charCodeAt(c.tailStart - 1) === c.prefix.charCodeAt(c.tailStart - 1) &&
      text.startsWith(c.prefix)
    ) {
      const res = splitBlocksFrom(text, c.tailStart, c.tailFenced, c.committed);
      const nextPrefix = res.nextTailStart === c.tailStart ? c.prefix : text.slice(0, res.nextTailStart);
      streamSplitCache[idx] = { text, prefix: nextPrefix, committed: res.nextCommitted, tailStart: res.nextTailStart, tailFenced: res.nextTailFenced };
      return res.blocks;
    }
  }
  const res = splitBlocksFrom(text, 0, "", []);
  if (res.nextTailStart > 0) {
    if (streamSplitCache.length >= STREAM_SPLIT_MAX) streamSplitCache.shift();
    streamSplitCache.push({
      text,
      prefix: text.slice(0, res.nextTailStart),
      committed: res.nextCommitted,
      tailStart: res.nextTailStart,
      tailFenced: res.nextTailFenced,
    });
  }
  if (text.length <= 65_536) {
    if (blockSplitLru.size >= BLOCK_SPLIT_LRU_MAX) {
      const oldest = blockSplitLru.keys().next().value;
      if (oldest !== undefined) blockSplitLru.delete(oldest);
    }
    blockSplitLru.set(text, res.blocks);
  }
  return res.blocks;
}

/** One top-level block. Memoised on its source, so while a reply streams only the block still growing is parsed again. */
const Block = memo(function Block({ source, notes, mark, inert, live }: { source: string; notes: Notes; mark?: MarkWords | undefined; inert?: boolean | undefined; live?: boolean | undefined }) {
  notesNow = notes;
  wordsNow = mark;
  inertNow = !!inert;
  liveNow = !!live;
  try {
    return <>{blocksOf(source.split("\n"))}</>;
  } finally {
    notesNow = NO_NOTES;
    wordsNow = undefined;
    inertNow = false;
    liveNow = false;
  }
});

export const Markdown = memo(function Markdown({ text, caret, mark, inert }: { text: string; caret?: boolean; mark?: MarkWords | undefined; /** Written by someone else: nothing in it can act on this device. */ inert?: boolean }) {
  const parts = splitBlocks(text);
  const notes = useMemo(() => notesOf(text), [text]);
  return (
    <div class="md">
      {parts.map((source, i) => <Block key={i} source={source} notes={source.includes("[^") ? notes : NO_NOTES} mark={mark} inert={inert} live={caret && i === parts.length - 1} />)}
      {caret && (parts.length ? <span class="caret-wrap"><span class="caret" aria-hidden="true" /></span> : <p class="md-p"><span class="caret" aria-hidden="true" /></p>)}
    </div>
  );
});
