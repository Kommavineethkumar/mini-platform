// Safe GitHub-flavoured Markdown for model text: paragraphs, headings, nested and task lists, tables, quotes, rules,
// code blocks, inline code, bold, italics, strikethrough, links.
// Builds vnodes directly (never innerHTML), so model output cannot inject markup.
import { Icon, IconSwapButton } from "@mini/kit";
import type { ComponentChildren, JSX } from "preact";
import { Fragment } from "preact";
import { memo } from "preact/compat";
import { useEffect, useRef } from "preact/hooks";
import { AnswerLink } from "./AnswerLink";
import { copyText } from "./copy";
import { CodeCallOpen } from "./copyCall";
import { tableTsv } from "./tableText";

const SAFE_URL = /^(https?:|mailto:)/i;
const WEB_URL = /^https?:/i;
const WORD = /[A-Za-z0-9]/;
const INLINE_HINT = /[`*_~[]|https?:\/\//;
const INLINE_PATTERN = "(`[^`\\n]+`)|(\\*\\*[^*\\n]+\\*\\*)|(\\[[^\\]\\n]+\\]\\([^)\\s]+\\))|(https?:\\/\\/[^\\s)<>\"']+[^\\s)<>\"'.,;:!?])|(\\*[^*\\n]+\\*|_[^_\\n]+_)|(~~[^~\\n]+~~)";
const INLINE_RE_POOL = [
  new RegExp(INLINE_PATTERN, "g"),
  new RegExp(INLINE_PATTERN, "g"),
  new RegExp(INLINE_PATTERN, "g"),
  new RegExp(INLINE_PATTERN, "g"),
];

function inline(text: string, key = 0, depth = 0): ComponentChildren[] {
  if (!text) return [];
  if (!INLINE_HINT.test(text)) return [text];
  const out: ComponentChildren[] = [];
  const re = INLINE_RE_POOL[depth] ?? new RegExp(INLINE_PATTERN, "g");
  re.lastIndex = 0;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = key;
  const nest = (s: string) => (depth < 3 ? inline(s, 0, depth + 1) : s);
  while ((m = re.exec(text))) {
    const t = m[0];
    // snake_case_names are not emphasis: an underscore pair counts only when it stands apart from a word.
    if (m[5] && t[0] === "_" && (WORD.test(text[m.index - 1] ?? "") || WORD.test(text[m.index + t.length] ?? ""))) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<code key={k++} class="md-code">{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k++}>{nest(t.slice(2, -2))}</strong>);
    else if (m[3]) {
      const i = t.indexOf("](");
      const label = t.slice(1, i);
      const href = t.slice(i + 2, -1);
      out.push(!SAFE_URL.test(href) ? label : WEB_URL.test(href)
        ? <AnswerLink key={k++} href={href} title={label}>{label}</AnswerLink>
        : <a key={k++} href={href} target="_blank" rel="noopener noreferrer">{label}</a>);
    } else if (m[4]) out.push(<AnswerLink key={k++} href={t}>{t}</AnswerLink>);
    else if (m[5]) out.push(<em key={k++}>{nest(t.slice(1, -1))}</em>);
    else if (m[6]) out.push(<del key={k++}>{nest(t.slice(2, -2))}</del>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// ---------------------------------------------------------------- block patterns

const FENCE = /^```/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const LIST = /^(\s*)([-*•+]|\d+[.)])\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const TABLE_ALIGN = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const MAX_DEPTH = 4;

const indentOf = (ws: string) => ws.replace(/\t/g, "    ").length;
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
  FENCE.test(lines[i]) || HEADING.test(lines[i]) || LIST.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]) || !!tableAt(lines, i);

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

const taskBox: JSX.CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", width: 13, height: 13, marginRight: 7, borderRadius: "var(--r-xs)", border: "1.5px solid var(--muted)", verticalAlign: "-2px", flex: "none" };

/** A list from line `i`: items at its indent, deeper ones nested under the item before them. */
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
      const ind = indentOf(m[1]);
      if (ind < base) break;
      if (ind >= base + 2 && items.length && depth < MAX_DEPTH) {
        const sub = list(lines, i, depth + 1, items[items.length - 1].children.length);
        items[items.length - 1].children.push(sub.node);
        i = sub.next;
        continue;
      }
      const t = TASK.exec(m[3]);
      items.push(t ? { text: t[2], task: t[1] !== " ", children: [] } : { text: m[3], children: [] });
      i++;
      continue;
    }
    // A continuation line of the item above: indented text that starts no block of its own.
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
          <li key={j} class={`md-task${it.task ? " done" : ""}`} style={{ listStyle: "none", marginLeft: -20 }}>
            <span aria-hidden="true" style={{ ...taskBox, ...(it.task ? { background: "var(--ok-wash)", borderColor: "var(--ok-ink)", color: "var(--ok-ink)" } : {}) }}>{it.task && <Icon name="check" size={9} stroke={2} />}</span>
            <span class="visually-hidden">{it.task ? "Done: " : "To do: "}</span>
            {inline(it.text)}{it.children}
          </li>
        ),
      )}
    </L>
  );
  return { node, next: i };
}

// ---------------------------------------------------------------- blocks

const cell: JSX.CSSProperties = { padding: "5px var(--sp-25)", borderBottom: "1px solid var(--hair)", verticalAlign: "top" };
const badge: JSX.CSSProperties = { fontFamily: "var(--mono)", fontSize: "var(--fs-micro)", letterSpacing: ".04em", textTransform: "uppercase", color: "var(--term-ink)", opacity: 0.75, pointerEvents: "none", userSelect: "none" };

/** Copies the table beside the pressed button as tab-separated text, as it is on screen now. */
function copyTable(e: MouseEvent): Promise<boolean> | false {
  const table = (e.currentTarget as HTMLElement | null)?.closest(".md-table-box")?.querySelector("table");
  return table ? copyText(tableTsv(table)) : false;
}

/**
 * A code block's text. Wider than its column it scrolls sideways: it then takes a Tab stop, so the arrow keys can scroll it
 * (WebKit gives a scroller none by itself). Code that fits takes none.
 */
function CodeText({ lang, code }: { lang?: string | undefined; code: string }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const wide = el.scrollWidth > el.clientWidth;
      for (const [name, value] of [["tabindex", "0"], ["role", "region"], ["aria-label", lang ? `${lang} code` : "Code"]] as const) if (wide) el.setAttribute(name, value); else el.removeAttribute(name);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [code, lang]);
  return <pre ref={ref} class="md-pre" data-lang={lang}><code>{code}</code></pre>;
}

function blocksOf(lines: string[], depth = 0): ComponentChildren[] {
  const blocks: ComponentChildren[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (FENCE.test(line)) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i++;
      const code = body.join("\n");
      blocks.push(
        <div key={k++} class="md-pre-wrap">
          <CodeText lang={lang || undefined} code={code} />
          <div class="md-pre-tools">
            {lang && <span class="md-lang" style={badge}>{lang.slice(0, 24)}</span>}
            <CodeCallOpen code={code} />
            <IconSwapButton class="md-copy" icon="copy" activeIcon="check" label={lang ? `Copy ${lang} code` : "Copy code"} activeLabel="Copied" size={13} onClick={() => copyText(code)} />
          </div>
        </div>,
      );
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
      blocks.push(<hr key={k++} class="md-hr" style={{ border: 0, borderTop: "1px solid var(--hair)", margin: "var(--sp-25) 0" }} />);
      i++;
      continue;
    }
    if (QUOTE.test(line) && depth < MAX_DEPTH) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].replace(QUOTE, ""));
      blocks.push(
        <blockquote key={k++} class="md-quote" style={{ margin: "0 0 var(--sp-2)", padding: "var(--sp-05) 0 var(--sp-05) var(--sp-3)", borderLeft: "3px solid var(--hair)", color: "var(--muted)" }}>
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
      const align = (c: number): JSX.CSSProperties => ({ ...cell, textAlign: table.aligns[c] ?? "left" });
      blocks.push(
        <div key={k++} class="md-table-box">
          <div class="md-table-wrap" tabIndex={0} role="region" aria-label="Table" style={{ overflowX: "auto", border: "1px solid var(--hair)", borderRadius: "var(--r-md)" }}>
            <table class="md-table" style={{ borderCollapse: "collapse", width: "100%", fontSize: "var(--fs-meta)" }}>
              <thead>
                <tr>{table.head.map((c, j) => <th key={j} scope="col" style={{ ...align(j), fontWeight: 650, background: "var(--wash)", whiteSpace: "nowrap" }}>{cellContent(c)}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map((r, n) => (
                  <tr key={n}>{table.head.map((_, j) => <td key={j} style={{ ...align(j), ...(n === rows.length - 1 ? { borderBottom: 0 } : {}) }}>{cellContent(r[j] ?? "")}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <IconSwapButton class="md-table-copy" icon="copy" activeIcon="check" label="Copy table" activeLabel="Copied" size={13} onClick={copyTable} />
        </div>,
      );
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
    const para: string[] = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) para.push(lines[i++]);
    blocks.push(<p key={k++} class="md-p">{inline(para.join("\n"))}</p>);
  }
  return blocks;
}

function splitBlocksFrom(text: string, startOffset: number, startFenced: boolean, committedPrefix: string[]): { blocks: string[]; nextCommitted: string[]; nextTailStart: number; nextTailFenced: boolean } {
  const slice = startOffset > 0 ? text.slice(startOffset) : text;
  const normalized = slice.includes("\r") ? slice.replace(/\r\n/g, "\n") : slice;
  const lines = normalized.split("\n");
  // The next line's shape justified the cached cut. An unfinished marker can become a list item as it grows.
  if (startOffset > 0 && (!lines[0].trim() || canContinueList(lines[0]))) {
    return splitBlocksFrom(text, 0, false, []);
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
    if (FENCE.test(lines[i])) fenced = !fenced;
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
    nextTailFenced: canCacheTail ? lastCommittedFenced : false,
  };
}

const BLOCK_SPLIT_LRU_MAX = 512;
const blockSplitLru = new Map<string, string[]>();

type StreamSplitEntry = {
  text: string;
  prefix: string;
  committed: string[];
  tailStart: number;
  tailFenced: boolean;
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
  const res = splitBlocksFrom(text, 0, false, []);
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
const Block = memo(function Block({ source }: { source: string }) {
  return <>{blocksOf(source.split("\n"))}</>;
});

export const Markdown = memo(function Markdown({ text, caret }: { text: string; caret?: boolean }) {
  const parts = splitBlocks(text);
  return (
    <div class="md">
      {parts.map((source, i) => <Block key={i} source={source} />)}
      {caret && (parts.length ? <span class="caret-wrap"><span class="caret" aria-hidden="true" /></span> : <p class="md-p"><span class="caret" aria-hidden="true" /></p>)}
    </div>
  );
});
