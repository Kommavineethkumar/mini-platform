// An answer's Markdown as HTML text, for a page that leaves Mini (html.ts), the clipboard and paper. It reads the marks the chat
// itself draws (ui/markdown.tsx) and writes only plain elements: every character of the answer is escaped, a link opens the web or a
// mail and nothing else, and a picture is named, never loaded. Pure. Maths comes from the caller, since drawing it needs the view.

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);

/** What stands where something private was taken out (hide.ts). */
export const HIDDEN_MARK = "[hidden]";

/** Draws maths as HTML text, or answers undefined when it is not maths it knows. */
import { CHART_FENCE, readChart } from "../pieces/chart";

/** Draws the text of a chart as the page wants it; undefined when it cannot, and its numbers then stand as a table. */
export type DrawChart = (code: string) => string | undefined;
export type DrawMath = (source: string, block: boolean) => string | undefined;

const SAFE_URL = /^(?:https?:\/\/|mailto:)/i;
const WORD = /[\p{L}\p{N}]/u;
const DEST = "[^()\\s]*(?:\\([^()\\s]*\\)[^()\\s]*)*";
const TITLE = "(?:[ \\t]+(?:\"[^\"\\n]*\"|'[^'\\n]*'))?";
const INLINE = [
  "(`+)([^\\n]*?[^`\\n])\\1(?!`)", // 1 2 code
  "\\*\\*\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*\\*\\*", // 3 bold and italic
  "\\*\\*(?!\\s)((?:[^*\\n]|\\*(?!\\*)|\\*(?=\\*\\*))+)\\*\\*(?!\\*)", // 4 bold, which may hold *italic*
  "__([^_\\s](?:[^_\\n]*[^_\\s])?)__", // 5 bold
  `(!?)\\[((?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\])*)\\]\\((${DEST})${TITLE}\\)`, // 6 7 8 picture or link
  "(https?:\\/\\/(?:[^\\s()<>\"']|\\([^\\s()<>\"']*\\))*(?:[^\\s()<>\"'.,;:!?]|\\([^\\s()<>\"']*\\)))", // 9 bare address
  "\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*", // 10 italic
  "_([^_\\s](?:[^_\\n]*[^_\\s])?)_", // 11 italic
  "~~([^~\\n]+)~~", // 12 struck out
  "(\\\\\\((?:[^\\n\\\\]|\\\\(?!\\)))+\\\\\\)|\\$\\$[^$\\n]+\\$\\$|\\$(?![\\s$])[^$\\n`]*[^$\\s`]\\$(?![\\w$]))", // 13 maths
  "<(sub|sup|kbd)>([^<\\n]+)<\\/\\14>", // 14 15
  "\\[\\^([^\\]\\s]+)\\]", // 16 footnote
  "\\\\([\\\\`*_{}\\[\\]()#+.!~|<>$-])", // 17 a mark written to be read as itself
  "(<br\\s*\\/?>)", // 18
].join("|");

type Notes = ReadonlyMap<string, { n: number; text: string }>;
interface How { math?: DrawMath | undefined; chart?: DrawChart | undefined; notes: Notes; /** Inside a link: no other link there. */ linked?: boolean; depth: number }

const plain = (s: string): string => escapeHtml(s).replaceAll(HIDDEN_MARK, '<span class="hid">hidden</span>');

function inline(text: string, how: How): string {
  if (how.depth > 4) return plain(text);
  const re = new RegExp(INLINE, "gi"), deeper: How = { ...how, depth: how.depth + 1 };
  let out = "", at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const all = m[0], before = WORD.test(text[m.index - 1] ?? ""), after = WORD.test(text[m.index + all.length] ?? "");
    // snake_case_names and 2*3*4 are not emphasis.
    const loose = (m[5] !== undefined || m[11] !== undefined) ? before || after : m[10] !== undefined && before && after;
    const maths = m[13] === undefined ? undefined : how.math?.(all, false);
    const note = m[16] === undefined ? undefined : how.notes.get(m[16]);
    if (loose || (m[13] !== undefined && maths === undefined) || (m[16] !== undefined && !note)) { re.lastIndex = m.index + 1; continue; }
    out += plain(text.slice(at, m.index));
    at = m.index + all.length;
    if (m[2] !== undefined) out += `<code>${plain(m[2].trim() || m[2])}</code>`;
    else if (m[3] !== undefined) out += `<strong><em>${inline(m[3], deeper)}</em></strong>`;
    else if (m[4] !== undefined || m[5] !== undefined) out += `<strong>${inline(m[4] ?? m[5] ?? "", deeper)}</strong>`;
    else if (m[7] !== undefined) {
      const href = m[8] ?? "", words = m[7] || (m[6] ? "Picture" : href), shown = inline(words, { ...deeper, linked: true });
      out += SAFE_URL.test(href) && !how.linked && !href.includes(HIDDEN_MARK) ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${shown}</a>` : shown;
    } else if (m[9] !== undefined) out += how.linked ? plain(all) : `<a href="${escapeHtml(all)}" rel="noopener noreferrer">${plain(all)}</a>`;
    else if (m[10] !== undefined || m[11] !== undefined) out += `<em>${inline(m[10] ?? m[11] ?? "", deeper)}</em>`;
    else if (m[12] !== undefined) out += `<del>${inline(m[12], deeper)}</del>`;
    else if (maths !== undefined) out += `<span class="md-math">${maths}</span>`;
    else if (m[14] !== undefined) out += `<${m[14].toLowerCase()}>${plain(m[15] ?? "")}</${m[14].toLowerCase()}>`;
    else if (note) out += `<sup>${note.n}</sup>`;
    else if (m[17] !== undefined) out += plain(m[17]);
    else if (m[18] !== undefined) out += "<br>";
  }
  return out + plain(text.slice(at));
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([^`]*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*•+]|\d{1,9}[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const NOTE = /^\s{0,3}\[\^([^\]\s]+)\]:\s*(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const MATH_OPEN = /^\s{0,3}(\$\$|\\\[)/;

/** The cells of a row, with a bar inside code or behind a backslash left in its cell. */
export function cellsOf(row: string): string[] {
  const out: string[] = [];
  let cell = "", code = false;
  const line = row.trim().replace(/^\|/, "");
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] ?? "";
    if (ch === "\\" && line[i + 1] === "|") { cell += "|"; i++; continue; }
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { out.push(cell.trim()); cell = ""; continue; }
    cell += ch;
  }
  if (cell.trim()) out.push(cell.trim());
  return out;
}
const tableAt = (lines: readonly string[], i: number): boolean => {
  const row = lines[i] ?? "", rule = lines[i + 1] ?? "";
  return row.includes("|") && rule.includes("-") && TABLE_RULE.test(rule) && cellsOf(rule).length === cellsOf(row).length;
};
const alignOf = (rule: string): string => { const l = rule.startsWith(":"), r = rule.endsWith(":"); return l && r ? "center" : r ? "right" : ""; };
const indentOf = (line: string): number => (/^\s*/.exec(line)?.[0] ?? "").replace(/\t/g, "    ").length;
const starts = (lines: readonly string[], i: number): boolean => { const t = lines[i] ?? ""; return FENCE.test(t) || HEADING.test(t) || RULE.test(t) || QUOTE.test(t) || ITEM.test(t) || MATH_OPEN.test(t) || tableAt(lines, i); };

/** One list, with what stands under each item (more words, code, a list in it) read as the item's own. */
function list(lines: readonly string[], from: number, how: How): { html: string; next: number } {
  const first = ITEM.exec(lines[from] ?? ""), base = indentOf(lines[from] ?? ""), numbered = /\d/.test(first?.[2] ?? "");
  const items: string[] = [];
  let i = from, loose = false;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i] ?? "");
    if (!m || indentOf(lines[i] ?? "") < base || indentOf(lines[i] ?? "") > base + 1 || /\d/.test(m[2] ?? "") !== numbered || RULE.test(lines[i] ?? "")) break;
    const under = base + (m[2]?.length ?? 1) + 1, body = [m[3] ?? ""];
    i++;
    while (i < lines.length) {
      const line = lines[i] ?? "";
      if (!line.trim()) {
        const next = lines.slice(i).findIndex((l) => l.trim()), ahead = lines[i + next] ?? "";
        if (next < 0 || (indentOf(ahead) < Math.min(under, base + 2) && !(ITEM.test(ahead) && indentOf(ahead) === base))) break;
        if (indentOf(ahead) === base) { loose = true; i += next; break; }
        body.push("");
        i++;
        continue;
      }
      const deep = indentOf(line);
      if (deep > base + 1) body.push(line.replace(/\t/g, "    ").slice(Math.min(deep, Math.max(base + 2, Math.min(under, deep)))));
      else if (!starts(lines, i) && !ITEM.test(line)) body.push(line.trim());
      else break;
      i++;
    }
    const task = TASK.exec(body[0] ?? "");
    if (task) body[0] = task[2] ?? "";
    // One line of words stands in the item without a paragraph of its own.
    const parts = blocks(body, how), html = parts.join("").replace(/^<p>([\s\S]*?)<\/p>/, "$1");
    items.push(task ? `<li class="task${task[1] === " " ? "" : " on"}"><span class="box">${task[1] === " " ? "☐" : "☑"}</span><div>${html}</div></li>` : `<li>${html}</li>`);
    if (i >= lines.length || !(lines[i] ?? "").trim()) break;
  }
  const tag = numbered ? "ol" : "ul", start = Number.parseInt(first?.[2] ?? "1", 10);
  return { html: `<${tag}${numbered && start !== 1 && Number.isFinite(start) ? ` start="${start}"` : ""}${loose ? ' class="loose"' : ""}>${items.join("")}</${tag}>`, next: i };
}

function blocks(lines: readonly string[], how: How): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const text = lines[i] ?? "";
    if (!text.trim() || NOTE.test(text)) { i++; continue; }
    const fence = FENCE.exec(text);
    if (fence) {
      const mark = fence[1] ?? "```", lang = (fence[2] ?? "").trim().split(/\s/)[0] ?? "", code: string[] = [];
      for (i++; i < lines.length; i++) {
        const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[i] ?? "")?.[1];
        if (close && close[0] === mark[0] && close.length >= mark.length) { i++; break; }
        code.push(lines[i] ?? "");
      }
      if (lang.toLowerCase() === CHART_FENCE) {
        const drawn = how.chart?.(code.join("\n"));
        if (drawn !== undefined) { out.push(drawn); continue; }
        const { title, rows, chart } = readChart(code.join("\n"), true), cell = (tag: string, words: string, k: number) => `<${tag}${k ? ' style="text-align:right"' : ""}>${plain(words)}</${tag}>`;
        if (rows) {
          out.push(...(title ? [`<p><strong>${plain(title)}</strong></p>`] : []), `<div class="table"><table><thead><tr>${rows.head.map((h, k) => cell("th", h, k)).join("")}</tr></thead><tbody>${rows.rows.map((r) => `<tr>${rows.head.map((_, k) => cell("td", r[k] ?? "", k)).join("")}</tr>`).join("")}</tbody></table></div>`, ...(chart?.note ? [`<p>${plain(chart.note)}</p>`] : []));
          continue;
        }
      }
      out.push(`<pre${/^[\w+#.-]{1,20}$/.test(lang) ? ` data-lang="${escapeHtml(lang)}"` : ""}><code>${plain(code.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = HEADING.exec(text);
    // The page's name is its only first heading and each speaker a second, so an answer's own start at the third.
    if (heading) { const level = Math.min(6, (heading[1]?.length ?? 1) + 2); out.push(`<h${level}>${inline(heading[2] ?? "", how)}</h${level}>`); i++; continue; }
    if (RULE.test(text)) { out.push("<hr>"); i++; continue; }
    if (QUOTE.test(text)) {
      const inner: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i] ?? ""); i++) inner.push(QUOTE.exec(lines[i] ?? "")?.[1] ?? "");
      out.push(`<blockquote>${how.depth > 4 ? plain(inner.join(" ")) : blocks(inner, { ...how, depth: how.depth + 1 }).join("")}</blockquote>`);
      continue;
    }
    const open = MATH_OPEN.exec(text)?.[1];
    if (open) {
      const end = open === "$$" ? "$$" : "\\]", rest = lines.slice(i).join("\n"), from = rest.indexOf(open) + open.length, to = rest.indexOf(end, from);
      const body = to < 0 ? "" : rest.slice(from, to).trim(), drawn = body && !rest.slice(to + end.length).split("\n")[0]?.trim() ? how.math?.(`$$${body}$$`, true) : undefined;
      if (drawn !== undefined) { out.push(`<div class="md-math-block">${drawn}</div>`); i += rest.slice(0, to).split("\n").length; continue; }
      if (body) { out.push(`<pre><code>${plain(body)}</code></pre>`); i += rest.slice(0, to).split("\n").length; continue; }
    }
    if (tableAt(lines, i)) {
      const head = cellsOf(text), align = cellsOf(lines[i + 1] ?? "").map(alignOf), rows: string[] = [];
      const side = (k: number): string => (align[k] ? ` style="text-align:${align[k]}"` : "");
      for (i += 2; i < lines.length && (lines[i] ?? "").trim() && (lines[i] ?? "").includes("|"); i++) {
        const row = cellsOf(lines[i] ?? "");
        rows.push(`<tr>${head.map((_, k) => `<td${side(k)}>${inline(row[k] ?? "", how)}</td>`).join("")}</tr>`);
      }
      out.push(`<div class="table"><table><thead><tr>${head.map((h, k) => `<th scope="col"${side(k)}>${inline(h, how)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`);
      continue;
    }
    if (ITEM.test(text)) {
      const one = how.depth > 6 ? { html: `<p>${plain(text)}</p>`, next: i + 1 } : list(lines, i, { ...how, depth: how.depth + 1 });
      out.push(one.html);
      i = Math.max(one.next, i + 1);
      continue;
    }
    const words: string[] = [];
    while (i < lines.length && (lines[i] ?? "").trim() && !NOTE.test(lines[i] ?? "") && (!words.length || !starts(lines, i))) words.push((lines[i++] ?? "").trim());
    out.push(`<p>${inline(words.join("\n"), { ...how, depth: 0 }).replace(/\n/g, "<br>")}</p>`);
  }
  return out;
}

/** The footnotes, numbered as they are first pointed at. */
function notesOf(text: string): Notes {
  const said = new Map<string, string>(), out = new Map<string, { n: number; text: string }>();
  if (!text.includes("[^")) return out;
  for (const line of text.split("\n")) { const m = NOTE.exec(line); if (m?.[1]) said.set(m[1], m[2] ?? ""); }
  for (const m of text.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) { const key = m[1] ?? "", words = said.get(key); if (words !== undefined && !out.has(key)) out.set(key, { n: out.size + 1, text: words }); }
  return out;
}

export function wordsHtml(markdown: string, math?: DrawMath, chart?: DrawChart): string {
  const text = markdown.replace(/\r\n?/g, "\n"), how: How = { math, chart, notes: notesOf(text), depth: 0 };
  const out = blocks(text.split("\n"), how);
  if (how.notes.size) out.push(`<ol class="notes">${[...how.notes.values()].map((n) => `<li>${inline(n.text, how)}</li>`).join("")}</ol>`);
  return out.join("\n");
}

/** What a person typed: their line breaks stay, and nothing in it is read as a mark but addresses and code. */
export function typedHtml(text: string): string {
  const out: string[] = [];
  const parts = text.replace(/\r\n?/g, "\n").trim().split(/(^```[^\n]*\n[\s\S]*?^```\s*$)/m);
  for (const part of parts) {
    const code = /^```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(part);
    if (code) { out.push(`<pre><code>${plain(code[1] ?? "")}</code></pre>`); continue; }
    for (const para of part.trim().split(/\n{2,}/)) {
      if (!para.trim()) continue;
      let html = "", at = 0;
      for (const m of para.matchAll(/https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)]/g)) {
        html += `${plain(para.slice(at, m.index))}<a href="${escapeHtml(m[0])}" rel="noopener noreferrer">${plain(m[0])}</a>`;
        at = m.index + m[0].length;
      }
      out.push(`<p>${(html + plain(para.slice(at))).replace(/\n/g, "<br>")}</p>`);
    }
  }
  return out.join("\n");
}

/** Markdown as plain words: no marks, a link with its address, a table's cells with tabs between them. */
export function plainWords(md: string): string {
  const out: string[] = [];
  let fence = "", chart = false;
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  for (const [i, line] of lines.entries()) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || line.trim().startsWith(fence))) { chart = !fence && new RegExp(`^\\s*[\`~]+\\s*${CHART_FENCE}\\s*$`, "i").test(line); fence = fence ? "" : mark; continue; }
    // A chart as its title and its numbers: how it was to be drawn says nothing here.
    if (fence && chart) { const named = /^\s*(title|type|unit|source|note):\s*(.*)$/i.exec(line); if (named) { if (/^(?:title|note)$/i.test(named[1] ?? "")) out.push(named[2] ?? ""); else if (/^source$/i.test(named[1] ?? "")) out.push(line.trim()); } else if (!TABLE_RULE.test(line)) out.push(line.includes("|") ? cellsOf(line).join("\t") : line); continue; }
    if (fence) { out.push(line); continue; }
    if (TABLE_RULE.test(line) && line.includes("-") && line.includes("|") && i > 0) continue;
    const row = line.includes("|") && (tableAt(lines, i) || /^\s*\|.*\|\s*$/.test(line));
    out.push((row ? cellsOf(line).join("\t") : RULE.test(line) ? "" : line)
      .replace(/^ {0,3}#{1,6}\s+/, "").replace(/^ {0,3}>\s?/, "")
      .replace(/^(\s*)[-*+]\s+\[ \]\s+/, "$1☐ ").replace(/^(\s*)[-*+]\s+\[[xX]\]\s+/, "$1☑ ").replace(/^(\s*)[-*+]\s+/, "$1• ")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => (t === u ? u : `${t} (${u.replace(/^mailto:/, "")})`))
      .replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2").replace(/~~(.+?)~~/g, "$1").replace(/`([^`\n]+)`/g, "$1").replace(/<br\s*\/?>/gi, "\n"));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
