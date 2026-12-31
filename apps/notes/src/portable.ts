// Notes in and out as files. Pure: bundled into worker.js (`notes.export.v1`, `notes.import.v1`) and used by the view, which
// exports the text on screen. A note leaves as a Markdown file (its text under a small header naming its title and tags) or
// as a web page that stands alone (every character of the note escaped, nothing loaded, nothing run). A `.md` file comes in
// as a plain note, or is skipped with a reason a person can read. Nothing here touches storage or the disk.
import { FORMULA } from "./rich/formula";
import { isDiagram } from "./rich/diagram";
import { columnsHtml } from "./columns/html";
import { columnLines } from "./columns/model";
import { boxHtml, diagramHtml, formulaHtml, richCss, type Mail } from "./rich/html";
import { boxAt, formulaAt, isMathCode, startsFormula } from "./rich/read";
import { MAX_TEXT, TAG_BODY, TASK_LINE, WIKI_LINK, extractTags, nameKey, safeUrl, titleOf, type Note, wrongInput } from "./core";
import { footnotesOf, placeOfLink, type Footnotes } from "./facts/footnotes";
import { LOOK_KEYS, hasLook, lookFromHeader, lookLines, lookOf, type NoteLook } from "./look/model";
import { drawnWidth } from "./pictures/draw/png";
import { pictureName, picturePath, pictureRow } from "./pictures/model";
import { nameOf, recordingPath } from "./recordings/model";

export type ExportFormat = "markdown" | "html";
/** A note as a file: what to call it, what it is, and its whole text. */
export interface ExportedFile { fileName: string; mime: string; text: string; title: string }
type Exportable = Pick<Note, "text" | "createdAt" | "updatedAt" | "look">;

/** The `format` an export was asked for: Markdown when left out. */
export function exportFormat(v: unknown): ExportFormat {
  if (v === undefined || v === null) return "markdown";
  if (v !== "markdown" && v !== "html") throw wrongInput('"format" must be markdown or html');
  return v;
}

/** Names Windows keeps for itself, whatever follows the dot. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A file name from a note's title: its own words in any language, minus what a disk refuses (`\ / : * ? " < > |`). */
export function exportFileName(title: string, ext: "md" | "html"): string {
  // Control characters go too (a tab is a space first): no disk takes them in a name.
  const printable = [...title.replace(/\s+/g, " ")].filter((ch) => { const c = ch.charCodeAt(0); return c >= 32 && c !== 127; }).join("");
  let base = printable.replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  if ([...base].length > 80) base = [...base].slice(0, 80).join("").trim();
  if (RESERVED.test(base)) base = `${base} note`;
  return `${base || "Untitled"}.${ext}`;
}

const isoOf = (ms: number): string | undefined => {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
};

/**
 * The note as a Markdown file: a header other tools read (title, the note's `#tags`, when it was made and last edited), a
 * blank line, then the text exactly as written. `readMarkdownFile` takes the header off again.
 */
export function noteMarkdown(note: Exportable, text = note.text): string {
  const created = isoOf(note.createdAt);
  const updated = isoOf(note.updatedAt);
  const head = [
    "---",
    `title: ${JSON.stringify(titleOf(note.text))}`,
    `tags: [${extractTags(note.text).join(", ")}]`,
    ...(created ? [`created: ${created}`] : []),
    ...(updated ? [`updated: ${updated}`] : []),
    ...lookLines(note),
    "---",
  ];
  return `${head.join("\n")}\n\n${text}${text.endsWith("\n") ? "" : "\n"}`;
}

// ---------------------------------------------------------------- the note as a web page

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Text as HTML shows it: the five characters that could start markup or end an attribute become entities. */
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);

// The preview's own grammar (markdown.tsx), which draws vnodes; this writes the same blocks as text.
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const INLINE_RE = new RegExp([
  "(`+)([\\s\\S]*?)\\1", // 1 2: code span
  WIKI_LINK, // 3 4: [[title|shown]]
  "!?\\[([^\\]\\n]{0,1000})\\]\\(([^)\\s]+)\\)", // 5 6: [label](url), and ![label](url), a picture
  "\\*\\*([^*\\n]+)\\*\\*", // 7: bold
  "~~([^~\\n]+)~~", // 8: struck
  "\\*([^*\\s](?:[^*\\n]*[^*\\s])?)\\*", // 9: emphasis
  "(https?:\\/\\/[^\\s<>\\]]+)", // 10: bare link
  `(^|[^\\w&/#])#(${TAG_BODY})`, // 11 12: #tag
  "\\[\\^([A-Za-z0-9_-]{1,60})\\](?!:)", // 13: a footnote's mark
  FORMULA, // 14
].join("|"), "gu");

/**
 * A bare address without the punctuation that ends its sentence, and without a closing `)` it never opened: the preview's
 * rule (kinLinks.ts `trimBareLinkTail`), repeated here because that module talks to the shell and a worker cannot load it.
 * portable.test.ts holds the two to the same answers.
 */
function bareLink(url: string): string {
  let unpaired = 0;
  for (const c of url) {
    if (c === ")") unpaired++;
    if (c === "(") unpaired--;
  }
  let end = url.length;
  while (end > 0) {
    const last = url[end - 1] ?? "";
    if (last === ")" && unpaired > 0) { unpaired--; end--; continue; }
    if (/[.,;:!?'"]/.test(last)) { end--; continue; }
    break;
  }
  return url.slice(0, end);
}

/** A link out of the page: only an address `safeUrl` passes, and it tells the site nothing about where it was pressed. */
const anchor = (url: string, label: string) => `<a href="${escapeHtml(url)}" rel="noopener noreferrer">${label}</a>`;

/** The place of a workspace picture, filled by `withPictures`. Nothing a note says can write one: its text is escaped. */
const pictureSlot = (label: string, path: string) => `<img data-picture="${escapeHtml(path)}" alt="${escapeHtml(label.trim() || pictureName(path))}">`;
/**
 * The pictures of the page put into it as `data:` addresses, by workspace path, so the file still stands alone. One that is
 * not among them (the worker has none; a picture kept on another computer) is named in words.
 */
const withPictures = (html: string, pictures?: ReadonlyMap<string, string>): string =>
  html.replace(/<img data-picture="([^"]*)" alt="([^"]*)">/g, (_, path: string, label: string) => {
    const data = pictures && [...pictures].find(([p]) => escapeHtml(p) === path)?.[1];
    return data && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(data) ? `<img src="${data}" alt="${label}"${widthOf(data)}>` : `<em>[Picture: ${label}]</em>`;
  });

/** A drawing stands as large as it was drawn; the pages' own styles keep it inside the text. */
const widthOf = (data: string): string => { const w = drawnWidth(data); return w ? ` width="${w}"` : ""; };

/** Set while the text is made for a mail or a document it is pasted into, and not for a page of its own. */
let mail: Mail | undefined;

/** One line of a note's Markdown as HTML text, Pictures that are not handed over are named in words. */
export const inlineHtml = (text: string, forMail?: Mail, pictures?: ReadonlyMap<string, string>): string => { const was = mail; mail = forMail; try { return withPictures(inline(text), pictures); } finally { mail = was; } };

/** The footnotes of the note being written out, for its marks. Set and cleared by `markdownHtml`, which runs to its end at once. */
let foot: Footnotes | null = null;

function inline(text: string): string {
  let out = "";
  let at = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const i = m.index ?? 0;
    if (i > at) out += escapeHtml(text.slice(at, i));
    at = i + m[0].length;
    if (m[1] !== undefined) { const code = m[2] ?? ""; out += `<code>${escapeHtml(code.trim() || code)}</code>`; }
    // `data-wiki`: the words are the title itself, so the link can be written again where this comes back (insert/fromHtml.ts). A title that other words stand for is not told to whoever gets the page.
    else if (m[3] !== undefined) out += `<span class="wiki"${m[4] === undefined ? " data-wiki" : ""}>${escapeHtml((m[4] ?? m[3]).trim())}</span>`;
    else if (m[5] !== undefined) {
      const image = m[0].startsWith("!"), path = image ? picturePath(m[6]) : null;
      if (path) { out += pictureSlot(m[5], path); continue; }
      // Sound can't leave with a page: its name says that there is one.
      const sound = image ? recordingPath(m[6]) : null;
      if (sound) { out += `<em>Voice recording: ${escapeHtml(nameOf({ label: (m[5] ?? "").trim(), path: sound }))}</em>`; continue; }
      if (image) out += "!";
      // The app a fact is from, or the thing in it, can't be opened from a file.
      if (placeOfLink(m[6]) && m[5]) { out += escapeHtml(m[5]); continue; }
      const url = safeUrl(m[6]);
      const label = inline(m[5] || (m[6] ?? ""));
      // A link whose address is not http(s) or mailto is shown as its words, never as something to press.
      out += url ? anchor(url, label) : `<span>${label}</span>`;
    } else if (m[7] !== undefined) out += `<strong>${inline(m[7])}</strong>`;
    else if (m[8] !== undefined) out += `<del>${inline(m[8])}</del>`;
    else if (m[9] !== undefined) out += `<em>${inline(m[9])}</em>`;
    else if (m[10] !== undefined) {
      const raw = bareLink(m[10]);
      const url = safeUrl(raw);
      out += (url ? anchor(url, escapeHtml(raw)) : escapeHtml(raw)) + escapeHtml(m[10].slice(raw.length));
    } else if (m[12] !== undefined) {
      const tag = m[12].replace(/[/-]+$/, "");
      out += `${escapeHtml(m[11] ?? "")}<span class="tag">#${escapeHtml(tag)}</span>${escapeHtml(m[12].slice(tag.length))}`;
    } else if (m[13] !== undefined) {
      const note = foot?.of.get(m[13]);
      out += note ? `<sup><a href="#fn-${note.no}">${note.no}</a></sup>` : escapeHtml(m[0]);
    } else if (m[14] !== undefined) out += formulaHtml(m[14], false, mail);
  }
  return out + escapeHtml(text.slice(at));
}

const cells = (row: string): string[] => row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((s) => s.trim().replace(/\\\|/g, "|"));
const alignOf = (rule: string): string => {
  const r = rule.trim();
  const side = r.startsWith(":") && r.endsWith(":") ? "center" : r.endsWith(":") ? "right" : r.startsWith(":") ? "left" : "";
  return side ? ` style="text-align:${side}"` : "";
};
/** Quotes inside quotes that are written as such, as in the preview; the marks past them are words. */
const QUOTES_DEEP = 40;
let deep = 0;
const line = (lines: string[], i: number): string => lines[i] ?? "";
const isTableStart = (lines: string[], i: number) => line(lines, i).includes("|") && i + 1 < lines.length && line(lines, i + 1).includes("-") && TABLE_RULE.test(line(lines, i + 1)) && cells(line(lines, i + 1)).length === cells(line(lines, i)).length;
const startsBlock = (lines: string[], i: number) => { const t = line(lines, i); return FENCE.test(t) || HEADING.test(t) || RULE.test(t) || QUOTE.test(t) || ITEM.test(t) || isTableStart(lines, i) || (startsFormula(t) && !!formulaAt((k) => lines[k], i)); };

/** What is in a quote or a box. */
const inQuote = <T,>(make: () => T): T => { deep++; try { return make(); } finally { deep--; } };

function blocks(lines: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const text = line(lines, i);
    if (!text.trim()) { i++; continue; }

    const fence = text.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const close = line(lines, i).match(FENCE);
        if (close && close[1]?.[0] === fence[1]?.[0] && (close[1]?.length ?? 0) >= (fence[1]?.length ?? 0) && !close[2]?.trim()) { i++; break; }
        body.push(line(lines, i)); i++;
      }
      const lang = fence[2]?.trim().split(/\s+/)[0], code = body.join("\n");
      out.push(isDiagram(lang) ? diagramHtml(code, mail) : isMathCode(lang) ? formulaHtml(code, true, mail) : `<pre><code${lang && /^[\w+#.-]{1,20}$/.test(lang) ? ` class="language-${lang}"` : ""}>${escapeHtml(code)}</code></pre>`);
      continue;
    }

    const formula = startsFormula(text) ? formulaAt((k) => lines[k], i) : null;
    if (formula) { out.push(formulaHtml(formula.tex, true, mail)); i = formula.to; continue; }

    const h = text.match(HEADING);
    if (h) { const level = h[1]?.length ?? 1; out.push(`<h${level}>${inline(h[2] ?? "")}</h${level}>`); i++; continue; }

    if (RULE.test(text)) { out.push("<hr>"); i++; continue; }

    if (QUOTE.test(text) && deep < QUOTES_DEEP) {
      const box = boxAt((k) => lines[k], i);
      if (box) {
        const title = box.head.title ? inline(box.head.title) : "", inside = (ls: readonly string[]) => inQuote(() => (mail?.blocks ?? ((t: string) => blocks(t.split("\n")).join("\n")))(ls.join("\n")));
        out.push(box.head.look === "columns" ? columnsHtml(box.head, title, columnLines(box.body).map(inside), !!mail) : boxHtml(box.head, title, inside(box.body), mail));
        i = box.to;
        continue;
      }
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(line(lines, i))) { inner.push(line(lines, i).match(QUOTE)?.[1] ?? ""); i++; }
      out.push(`<blockquote>${inQuote(() => blocks(inner)).join("\n")}</blockquote>`);
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = cells(text);
      const align = cells(line(lines, i + 1)).map(alignOf);
      i += 2;
      const rows: string[] = [];
      while (i < lines.length && line(lines, i).trim() && line(lines, i).includes("|")) {
        const r = cells(line(lines, i));
        rows.push(`<tr>${head.map((_, k) => `<td${align[k] ?? ""}>${inline(r[k] ?? "")}</td>`).join("")}</tr>`);
        i++;
      }
      out.push(`<table><thead><tr>${head.map((c, k) => `<th scope="col"${align[k] ?? ""}>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`);
      continue;
    }

    if (ITEM.test(text)) {
      const items: string[] = [];
      while (i < lines.length && ITEM.test(line(lines, i))) {
        const raw = line(lines, i);
        const m = raw.match(ITEM);
        const depth = Math.min(6, Math.floor((m?.[1] ?? "").replace(/\t/g, "  ").length / 2));
        const style = depth ? ` style="margin-left:${depth * 18}px"` : "";
        const task = raw.match(TASK_LINE);
        const marker = m?.[2] ?? "";
        if (task) items.push(`<li class="task"${style}><input type="checkbox" disabled${task[2] !== " " ? " checked" : ""}> ${inline((task[3] ?? "").slice(1).trim())}</li>`);
        else if (/\d/.test(marker)) items.push(`<li class="num"${style}><span class="marker">${escapeHtml(marker.replace(")", "."))}</span> ${inline(m?.[3] ?? "")}</li>`);
        else items.push(`<li${style}>${inline(m?.[3] ?? "")}</li>`);
        i++;
      }
      out.push(`<ul>\n${items.join("\n")}\n</ul>`);
      continue;
    }

    if (pictureRow(text)) {
      const row: string[] = [];
      while (pictureRow(line(lines, i))) { row.push(inline(line(lines, i).trim())); i++; }
      out.push(`<p class="pictures">${row.join(" ")}</p>`);
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && line(lines, i).trim() && (para.length === 0 || !startsBlock(lines, i))) { para.push(inline(line(lines, i).trim())); i++; }
    out.push(`<p>${para.join("<br>")}</p>`);
  }
  return out;
}

/** A note's Markdown as HTML text, block by block as the preview draws it. Whatever the note says is escaped. */
export function markdownHtml(text: string, pictures?: ReadonlyMap<string, string>, forMail?: Mail): string {
  const lines = text.split(/\r\n|\r|\n/), notes = text.includes("[^") ? footnotesOf(lines) : null;
  const was = { foot, mail };
  foot = notes;
  mail = forMail;
  try {
    const out = blocks(notes ? lines.filter((_, i) => !notes.lines.has(i)) : lines);
    if (notes) out.push(`<hr>\n<ol class="notes">${notes.list.map((f) => `<li id="fn-${f.no}">${inline(f.text)}</li>`).join("")}</ol>`);
    return withPictures(out.join("\n"), pictures);
  } finally { ({ foot, mail } = was); }
}

// Plain, readable on paper and on a phone, light or dark by the reader's own setting. No fonts, images or scripts to fetch.
const PAGE_STYLE = [
  ":root{color-scheme:light dark}",
  "body{font:16px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem}", // style-ok: the exported page stands alone, without Mini's tokens
  "h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.4em 0 .5em}", // style-ok: the exported page stands alone, without Mini's tokens
  "pre{overflow:auto;padding:.75rem;border:1px solid;border-radius:6px}", // style-ok: the exported page stands alone, without Mini's tokens
  "code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}", // style-ok: the exported page stands alone, without Mini's tokens
  "blockquote{margin:1em 0;padding-left:1em;border-left:3px solid}", // style-ok: the exported page stands alone, without Mini's tokens
  "table{border-collapse:collapse}th,td{border:1px solid;padding:.3em .6em}", // style-ok: the exported page stands alone, without Mini's tokens
  "ul{padding-left:1.4em}li.task,li.num{list-style:none}li.task{margin-left:-1.4em}li.num{margin-left:-1.4em}", // style-ok: the exported page stands alone, without Mini's tokens
  ".marker{font-variant-numeric:tabular-nums}.wiki{text-decoration:underline dotted}.tag,.tags{opacity:.75}",
  ".icon{font-size:3rem;line-height:1;margin:0 0 -.5rem}", // style-ok: the exported page stands alone, without Mini's tokens
  "footer{margin-top:3em;font-size:.85em}", // style-ok: the exported page stands alone, without Mini's tokens
].join("");

/** Added only to a page that holds pictures. */
const PICTURE_STYLE = "img{max-width:100%;max-height:30rem;height:auto;border-radius:6px;vertical-align:middle}li img,td img{max-height:6rem}.pictures{display:flex;flex-wrap:wrap;gap:.5rem}.pictures img{flex:0 1 auto;min-width:0}.pictures img:not(:only-child){max-width:calc(50% - .25rem);object-fit:contain}"; // style-ok: the exported page stands alone, without Mini's tokens

/** The text a file holds in place of the note's own: its sources written another way (leave/). The header and the name stay the note's. */
export interface WrittenAs { markdown?: string; html?: string; css?: string }

/** The note as one web page that needs nothing else: its title, its text drawn as the preview draws it, its tags. */
export function noteHtml(note: Exportable, pictures?: ReadonlyMap<string, string>, as: WrittenAs = {}): string {
  const title = escapeHtml(titleOf(note.text));
  const tags = extractTags(note.text);
  const updated = isoOf(note.updatedAt), body = as.html === undefined ? markdownHtml(note.text, pictures) : "";
  return [
    "<!doctype html>",
    '<html lang="und">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    ...(tags.length ? [`<meta name="keywords" content="${escapeHtml(tags.join(", "))}">`] : []),
    `<style>${PAGE_STYLE}${richCss(as.html ?? body, "page")}${pictures?.size || as.html?.includes("<img ") ? PICTURE_STYLE : ""}${as.css ?? ""}</style>`,
    "</head>",
    "<body>",
    "<article>",
    ...(lookOf(note).icon ? [`<p class="icon" aria-hidden="true">${lookOf(note).icon}</p>`] : []),
    as.html ?? body,
    "</article>",
    ...(tags.length || updated ? [
      "<footer>",
      ...(tags.length ? [`<p class="tags">Tags: ${tags.map((t) => `#${escapeHtml(t)}`).join(" ")}</p>`] : []),
      ...(updated ? [`<p class="tags">Last edited <time datetime="${updated}">${updated.slice(0, 10)}</time></p>`] : []),
      "</footer>",
    ] : []),
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** The note as a file in `format`, named after its title. `pictures`: the bytes of its pictures, for a web page to hold. */
export function exportNote(note: Exportable, format: ExportFormat, pictures?: ReadonlyMap<string, string>, as?: WrittenAs): ExportedFile {
  const title = titleOf(note.text);
  return format === "html"
    ? { fileName: exportFileName(title, "html"), mime: "text/html;charset=utf-8", text: noteHtml(note, pictures, as), title }
    : { fileName: exportFileName(title, "md"), mime: "text/markdown;charset=utf-8", text: noteMarkdown(note, as?.markdown), title };
}

// ---------------------------------------------------------------- a .md file as a note

/** A file handed to an import: its name and its text, already decoded. */
export interface ImportFile { name: string; text: string }
/** Why a file was not imported: `code` for programs, `reason` for people. */
export type SkipCode = "not_markdown" | "empty" | "too_long" | "not_text" | "unreadable" | "duplicate" | "not_saved";
export interface SkippedFile { file: string; code: SkipCode; reason: string; existing?: { id: string; title: string } }
export type ReadFile = { ok: true; file: string; title: string; text: string; /** Its icon and cover, from the header Notes wrote. */ look?: NoteLook } | ({ ok: false } & SkippedFile);

/** What an import did with every file it was given: each one is a new note or is listed with why it is not. */
export interface ImportReport { imported: { file: string; id: string; title: string }[]; skipped: SkippedFile[] }

/** Files one import call takes. More is a mistake or a flood: the view sends a long pick in several calls. */
export const IMPORT_MAX_FILES = 50;
export const SKIP_REASON: Record<Exclude<SkipCode, "duplicate">, string> = {
  not_markdown: "Not a Markdown file (.md)",
  empty: "The file is empty",
  // Grouped by hand: the worker's runtime has no locale data, and would write 200000.
  too_long: `Too long: a note holds up to ${String(MAX_TEXT).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} characters`,
  not_text: "Not a text file",
  unreadable: "Could not be read",
  not_saved: "Could not be saved",
};

const MD_NAME = /\.(md|markdown)$/i;
/** A header of `key: value` lines between two `---` lines at the top of a file (YAML front matter). */
const FRONT_MATTER = /^---\n([\s\S]*?)\n---[ \t]*(?:\n\n?|$)/;
// A title pasted from a web page can hold a line separator (U+2028), which `.` and `$` take for a line's end.
const HEADER_KEY = /^([A-Za-z_][\w-]*):[ \t]*([^\n]*)$/;
const HEADER_ITEM = /^[ \t]*-[ \t]+([^\n]*)$/;
const NOTE_TAG = new RegExp(`^${TAG_BODY}$`, "u");

/** A tag as another tool wrote it (`work`, `"#tax"`, `Home Office`) as a Notes tag, or null when it cannot be one. */
function noteTag(raw: string): string | null {
  const tag = raw.trim().replace(/^(["'])(.*)\1$/, "$2").trim().replace(/^#/, "").replace(/\s+/g, "-");
  return NOTE_TAG.test(tag) ? tag : null;
}

interface FileHeader {
  /** How much of the file the header takes, with the blank line under it. */
  length: number;
  title: string;
  /** Its tags that can be Notes tags, as `#tag` would be written. */
  tags: string[];
  /**
   * True when everything in it is carried by the note itself: only `title`, `tags`, `created`, `updated` and its icon and cover (what
   * `noteMarkdown` writes), and every tag can be a Notes tag. Such a header is taken off; any other stays in the text.
   */
  carried: boolean;
  look: NoteLook;
}

/** The header a file opens with, or null when it opens with anything else (a `---` rule over ordinary text is not one). */
function readHeader(text: string): FileHeader | null {
  const m = text.match(FRONT_MATTER);
  if (!m) return null;
  const out: FileHeader = { length: m[0].length, title: "", tags: [], carried: true, look: {} };
  const rawTags: string[] = [], looks = new Map<string, string>();
  let key = "";
  for (const line of (m[1] ?? "").split("\n")) {
    if (!line.trim()) continue;
    const pair = /^\s/.test(line) ? null : line.match(HEADER_KEY);
    if (pair) {
      key = pair[1] ?? "";
      const value = (pair[2] ?? "").trim();
      if (key === "title") out.title = headerTitle(line);
      else if (key === "tags") rawTags.push(...(value.match(/^\[(.*)\]$/)?.[1] ?? value).split(","));
      else if (LOOK_KEYS.includes(key) && !looks.has(key)) looks.set(key, value);
      else if (key !== "created" && key !== "updated") out.carried = false;
      continue;
    }
    // A list item or an indented line belongs to the key above it. Only `tags` is read that way.
    const item = line.match(HEADER_ITEM);
    if (!key || (!item && !/^\s/.test(line))) return null;
    if (key === "tags" && item) rawTags.push(item[1] ?? "");
    else out.carried = false;
  }
  if (!key) return null;
  // An icon or a cover of another program that Notes cannot show stays in the text, with the rest of its header.
  const { look, whole } = lookFromHeader((k) => looks.get(k));
  if (whole) out.look = look; else out.carried = false;
  for (const raw of rawTags) {
    if (!raw.trim()) continue;
    const tag = noteTag(raw);
    if (!tag) out.carried = false;
    else if (!out.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) out.tags.push(tag);
  }
  return out;
}
const OPENING_HEADING = /^\s{0,3}#{1,6}\s+\S/;

/** The file's own name: no folders in front, whichever way their slashes lean. */
const baseName = (name: string): string => name.split(/[\\/]/).pop()?.trim() ?? "";

function headerTitle(header: string): string {
  const raw = header.match(/^title:[ \t]*([^\n]*)$/)?.[1]?.trim() ?? "";
  if (raw.startsWith('"')) { try { const v: unknown = JSON.parse(raw); if (typeof v === "string") return v.trim(); } catch { /* not ours: read as written */ } }
  return raw.replace(/^'(.*)'$/, "$1").trim();
}

/**
 * One file as the note it would become, or why it is skipped. The text is kept as written, with three repairs a person
 * would not call changes: a byte-order mark is dropped, Windows and old Mac line ends become plain ones, and blank space
 * at the end goes. The title is the heading the file opens with. A file that opens with anything else gets its name on
 * top as a heading (`todo.md` → `# todo`), unless its first line already says that. A file Notes exported reads back as
 * the note's own text. A header from another tool gives its tags to the note as `#tags` on a last line (Notes keeps tags
 * in the text); it is taken off only when nothing else is in it, so a key Notes does not know is never lost.
 */
export function readMarkdownFile(file: unknown): ReadFile {
  const f = file as { name?: unknown; text?: unknown } | null | undefined;
  const name = typeof f?.name === "string" ? baseName(f.name).slice(0, 200) : "";
  const skip = (code: Exclude<SkipCode, "duplicate">): ReadFile => ({ ok: false, file: name || "Unnamed file", code, reason: SKIP_REASON[code] });
  if (!name || typeof f?.text !== "string") return skip("unreadable");
  if (!MD_NAME.test(name)) return skip("not_markdown");
  // Before any work on it: a file far past what a note holds is not walked character by character.
  if (f.text.length > MAX_TEXT * 2) return skip("too_long");
  if (f.text.includes("\u0000")) return skip("not_text");
  let body = f.text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const header = readHeader(body);
  const own = header?.carried ? header : null;
  if (own) body = body.slice(own.length);
  body = body.trimEnd();
  if (!body.trim()) return skip("empty");
  if (!OPENING_HEADING.test(body.replace(/^\s*\n/, ""))) {
    const wanted = titleOf(own?.title || name.replace(MD_NAME, "").trim() || "Untitled").trim();
    if (titleOf(body).trim() !== wanted) body = `# ${wanted}\n\n${body}`;
  }
  if (header?.tags.length) {
    const have = new Set(extractTags(body));
    const missing = header.tags.filter((t) => !have.has(nameKey(t)));
    if (missing.length) body = `${body}\n\n${missing.map((t) => `#${t}`).join(" ")}`;
  }
  if (body.length > MAX_TEXT) return skip("too_long");
  return { ok: true, file: name, title: titleOf(body), text: body, ...(own && hasLook(own.look) ? { look: own.look } : {}) };
}

/** What two texts are compared by when asking "is this note already here": the text without blank space at its end. */
export const sameTextKey = (text: string): string => text.trimEnd();
