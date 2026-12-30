// The reading model: positioned PDF text runs in, a structured document (headings, paragraphs, lists, code, tables,
// quotes, equations) out. It is a typed port of the `reading-document-model` / `buildPageContent` heuristics of the
// pdfjs_clone viewer, with two deliberate differences:
//   * it emits blocks (data), never HTML strings, so the reflow view renders with Preact and PDF text can never become markup;
//   * it is pure: no DOM, no pdf.js import. The pdf.js side lives in extract.ts and feeds `PageInput`s, so everything here
//     is unit-testable and the agent actions (actions.ts) run on the same blocks the person reads.
// Not ported: per-run fill colour (needs the operator list, which is the slow pass) and figure extraction.

import { firstOf, goesStraightOn, lastOf } from "./unspaced";

export const MODEL_VERSION = 1;

/** One positioned run of text, as pdf.js `getTextContent()` gives it. */
export interface TextRun {
  str: string;
  /** pdf.js text matrix `[a, b, c, d, e, f]`: e/f are the origin, c/d scale the glyphs. */
  transform: number[];
  width: number;
  dir?: string;
  /** Resolved PostScript-ish font name (e.g. "ABCDEF+Minion-BoldItalic"), when known. */
  fontName?: string;
}

export interface PageInput {
  pageNumber: number;
  /** The printed page label ("iv", "12"), falling back to the number. */
  label?: string;
  width: number;
  height: number;
  items: TextRun[];
  hasImages?: boolean;
}

export interface Span { t: string; b?: true; i?: true }

interface BlockBase { id: string; page: number; ordinal: number; text: string }
export type Block =
  | (BlockBase & { type: "heading"; level: 1 | 2 | 3; spans: Span[]; scale: number })
  | (BlockBase & { type: "paragraph"; spans: Span[] })
  | (BlockBase & { type: "small"; spans: Span[]; scale: number })
  | (BlockBase & { type: "list"; ordered: boolean; items: Span[][]; numbers?: number[] })
  | (BlockBase & { type: "code"; code: string })
  | (BlockBase & { type: "quote"; spans: Span[] })
  | (BlockBase & { type: "equation" })
  | (BlockBase & { type: "table"; rows: { header: boolean; spans: Span[] }[][] });
export type BlockType = Block["type"];

export interface ModelPage { pageNumber: number; label: string; hasImages: boolean; blocks: Block[]; text: string;
  /** Preview models only: this page's text has not been read yet. */
  pending?: true }
export interface Heading { id: string; page: number; level: 1 | 2 | 3; text: string }
export interface ReadingModel {
  version: number;
  bodyHeight: number;
  pages: ModelPage[];
  blocks: Block[];
  headings: Heading[];
  text: string;
  textLength: number;
  /** A viewport-first preview: the pages near the reader are real, the rest are `pending` placeholders. Never the agent's model. */
  partial?: true;
}

// ------------------------------------------------------------------------------------------------ small helpers

const BULLET_RE = /^([•▪◦‣·\-–—•▪◦‣*])\s+/;
const NUM_RE = /^(\d{1,3}[.)])\s+/;

const finite = (n: number) => Number.isFinite(n);
function median(values: number[], fallback: number): number {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : fallback;
}
export const normalizeText = (value: string) => value.replace(/\s+/g, " ").trim();

function stableHash(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(36);
}

interface FontStyle { bold: boolean; italic: boolean; serif: boolean; smallcaps: boolean; mono: boolean }
const PLAIN: FontStyle = { bold: false, italic: false, serif: true, smallcaps: false, mono: false };
/** Weight, slant, family class and small caps from a PostScript font name: the document's own typographic intent. */
export function styleFromFontName(name: string | undefined): FontStyle {
  if (!name) return PLAIN;
  const n = name.toLowerCase();
  return {
    bold: /bold|black|heavy|semibold|-sb\b|extrabold/.test(n),
    italic: /italic|oblique|-it\b|-ital/.test(n),
    serif: !/myriad|helvetica|arial|calibri|frutiger|verdana|tahoma|segoe|roboto|opensans|lato|sans|gothic|grotesk|futura|avenir|franklin/.test(n),
    smallcaps: /-sc\d|smallcap|-sc\b|caps/.test(n),
    mono: /mono|monospace|courier|consolas|menlo|source.?code|fira.?code|typewriter/.test(n),
  };
}

interface Run { x: number; y: number; w: number; h: number; str: string; dir: string; sourceIndex: number; style: FontStyle }
interface Line {
  y: number; h: number; sourceIndex: number; parts: Run[];
  rtl: boolean; bold: boolean; italic: boolean; sans: boolean; smallcaps: boolean; mono: boolean;
  x0: number; x1: number; spans: Span[]; text: string; flowGroup: string;
}

// ------------------------------------------------------------------------------------------------ spans

/** Merge neighbours with the same style, collapse whitespace and trim both ends. */
export function normalizeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    if (!s.t) continue;
    const last = out[out.length - 1];
    if (last && !!last.b === !!s.b && !!last.i === !!s.i) last.t += s.t;
    else out.push({ ...s });
  }
  for (const s of out) s.t = s.t.replace(/\s+/g, " ");
  // Whitespace may now sit at a seam between two spans: collapse it and trim the ends.
  for (let i = 1; i < out.length; i++) if (/\s$/.test(out[i - 1].t) && /^\s/.test(out[i].t)) out[i].t = out[i].t.replace(/^\s+/, "");
  while (out.length && !out[0].t.trimStart()) out.shift();
  if (out.length) out[0].t = out[0].t.trimStart();
  while (out.length && !out[out.length - 1].t.trimEnd()) out.pop();
  if (out.length) out[out.length - 1].t = out[out.length - 1].t.trimEnd();
  return out.filter((s) => s.t);
}
export const spansText = (spans: Span[]) => spans.map((s) => s.t).join("");

/** Join two lines of one paragraph: a line-end hyphen joins the word, a script without spaces goes straight on, anything else gets one space. */
function joinSpans(a: Span[], b: Span[]): Span[] {
  if (!a.length) return b.map((s) => ({ ...s }));
  if (!b.length) return a.map((s) => ({ ...s }));
  const left = a.map((s) => ({ ...s }));
  const last = left[left.length - 1];
  const right = b.map((s) => ({ ...s }));
  // "Saint-" and "Malo", "COVID-" and "19" keep theirs.
  if (/[\p{L}\p{N}_][-\u2010]$/u.test(last.t) && /^[\p{L}\p{N}_]/u.test(right[0].t)) { if (/^\p{Ll}/u.test(right[0].t)) last.t = last.t.slice(0, -1); return normalizeSpans([...left, ...right]); }
  if (goesStraightOn(lastOf(last.t), firstOf(right[0].t))) return normalizeSpans([...left, ...right]);
  return normalizeSpans([...left, { t: " " }, ...right]);
}
/** Drop a leading list marker from a line's spans. */
function stripMarker(spans: Span[], re: RegExp): Span[] {
  // The marker and its separating space can have different styles, so match across all spans.
  let skip = re.exec(spansText(spans))?.[0].length ?? 0;
  const copy: Span[] = [];
  for (const span of spans) {
    if (skip < span.t.length) copy.push({ ...span, t: span.t.slice(skip) });
    skip = Math.max(0, skip - span.t.length);
  }
  return normalizeSpans(copy);
}

// ------------------------------------------------------------------------------------------------ lines

/** Rows that share a baseline, then split wide horizontal gaps (table cells, margin numbers) into separate segments. */
function groupRuns(runs: Run[], pageW: number, medRunH: number, yTol: number): Line[] {
  const rows: { y: number; h: number; sourceIndex: number; parts: Run[] }[] = [];
  for (const run of runs.slice().sort((a, b) => b.y - a.y || a.x - b.x || a.sourceIndex - b.sourceIndex)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - run.y) <= yTol) {
      row.parts.push(run);
      row.h = Math.max(row.h, run.h);
      row.sourceIndex = Math.min(row.sourceIndex, run.sourceIndex);
    } else rows.push({ y: run.y, h: run.h, sourceIndex: run.sourceIndex, parts: [run] });
  }
  const splitGap = Math.max(pageW * 0.02, medRunH * 1.5, 12);
  const lines: Line[] = [];
  for (const row of rows) {
    const parts = row.parts.slice().sort((a, b) => a.x - b.x || a.sourceIndex - b.sourceIndex);
    let segment: Run[] = [];
    let prev: Run | null = null;
    const push = () => {
      if (!segment.length) return;
      lines.push(makeLine(row.y, segment));
      segment = [];
    };
    for (const part of parts) {
      const hasContent = part.str.trim().length > 0;
      if (hasContent && prev && part.x - (prev.x + prev.w) > splitGap) push();
      segment.push(part);
      if (hasContent) prev = part;
    }
    push();
  }
  return lines;
}

function makeLine(y: number, parts: Run[]): Line {
  let rtl = 0, bold = 0, italic = 0, sans = 0, smallcaps = 0, mono = 0, total = 0;
  for (const p of parts) {
    const n = p.str.length;
    total += n;
    if (p.dir === "rtl") rtl += n;
    if (p.style.bold) bold += n;
    if (p.style.italic) italic += n;
    if (!p.style.serif) sans += n;
    if (p.style.smallcaps) smallcaps += n;
    if (p.style.mono) mono += n;
  }
  const share = (n: number, t: number) => total > 0 && n / total > t;
  const isRtl = share(rtl, 0.5);
  const ordered = parts.slice().sort((a, b) => (isRtl ? b.x - a.x : a.x - b.x));
  const withContent = ordered.filter((p) => p.str.trim().length > 0);
  const bounds = withContent.length ? withContent : ordered;
  const h = Math.max(...parts.map((p) => p.h));
  const line: Line = {
    y, h, sourceIndex: Math.min(...parts.map((p) => p.sourceIndex)), parts: ordered,
    rtl: isRtl, bold: share(bold, 0.55), italic: share(italic, 0.55), sans: share(sans, 0.6), smallcaps: share(smallcaps, 0.6), mono: share(mono, 0.5),
    x0: Math.min(...bounds.map((p) => p.x)), x1: Math.max(...bounds.map((p) => p.x + p.w)), spans: [], text: "", flowGroup: "single",
  };
  const built = lineSpans(line);
  line.spans = built;
  line.text = normalizeText(spansText(built));
  return line;
}

/** A line's styled spans. PDF.js omits spaces between glyph runs separated by a visible gap ("defget_crypto_hash"); put one back. */
function lineSpans(line: Line): Span[] {
  const spans: Span[] = [];
  const spaceGap = Math.max(1.4, line.h * 0.22);
  let prevStart = 0, prevEnd: number | null = null, plain = "";
  const push = (t: string, run: Pick<Run["style"], "bold" | "italic">) => {
    const last = spans[spans.length - 1];
    if (last && !!last.b === run.bold && !!last.i === run.italic) last.t += t;
    else spans.push({ t, ...(run.bold ? { b: true as const } : {}), ...(run.italic ? { i: true as const } : {}) });
    plain += t;
  };
  for (const p of line.parts) {
    if (prevEnd !== null) {
      const gap = line.rtl ? prevStart - (p.x + p.w) : p.x - prevEnd;
      if (gap > spaceGap && plain.length && !/\s$/.test(plain) && !/^\s/.test(p.str)) push(" ", p.style);
    }
    push(p.str, p.style);
    prevStart = p.x;
    prevEnd = p.x + (p.w || 0);
  }
  return normalizeSpans(spans);
}

function toRuns(items: TextRun[]): Run[] {
  const runs: Run[] = [];
  items.forEach((it, sourceIndex) => {
    if (typeof it.str !== "string" || !Array.isArray(it.transform) || it.transform.length < 6) return;
    const t = it.transform;
    runs.push({
      x: t[4], y: t[5], w: Math.max(0, it.width || 0), h: Math.hypot(t[2], t[3]) || Math.abs(t[3]) || 10,
      str: it.str, dir: it.dir || "ltr", sourceIndex, style: styleFromFontName(it.fontName),
    });
  });
  return runs;
}

// ------------------------------------------------------------------------------------------------ running heads and feet

const normKey = (t: string) => t.toLowerCase().replace(/\s+/g, " ").replace(/\d+/g, "#").trim();

/** Texts of the lines in a page's top and bottom bands; ones that repeat across pages are page furniture. */
export function bandLineKeys(page: PageInput): string[] {
  const runs = toRuns(page.items).filter((r) => r.str.trim());
  if (!page.height || !runs.length) return [];
  const yTol = Math.max(1.5, Math.min(6, median(runs.map((r) => r.h), 10) * 0.3));
  const rows: { y: number; parts: Run[] }[] = [];
  for (const run of runs.slice().sort((a, b) => b.y - a.y || a.x - b.x || a.sourceIndex - b.sourceIndex)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - run.y) <= yTol) row.parts.push(run);
    else rows.push({ y: run.y, parts: [run] });
  }
  const topY = page.height * 0.9, botY = page.height * 0.085;
  const keys: string[] = [];
  for (const row of rows) {
    if (row.y < topY && row.y > botY) continue;
    const parts = row.parts.slice().sort((a, b) => a.x - b.x || a.sourceIndex - b.sourceIndex);
    const spaceGap = Math.max(1.4, median(parts.map((p) => p.h), 10) * 0.22);
    let text = "", prevEnd: number | null = null;
    for (const part of parts) {
      const gap = prevEnd === null ? 0 : part.x - prevEnd;
      if (text && gap > spaceGap && !/\s$/.test(text) && !/^\s/.test(part.str)) text += " ";
      text += part.str;
      prevEnd = part.x + part.w;
    }
    const key = normKey(text);
    if (key.length >= 3 && key.length <= 100) keys.push(key);
  }
  return keys;
}

/** Normalised band texts seen on enough pages to be a running head or foot. */
export function runningSetOf(pages: PageInput[]): Set<string> {
  const freq = new Map<string, number>();
  for (const page of pages) for (const key of new Set(bandLineKeys(page))) freq.set(key, (freq.get(key) ?? 0) + 1);
  const min = Math.min(3, Math.max(2, Math.floor(pages.length / 20)));
  return new Set([...freq].filter(([, n]) => n >= min).map(([k]) => k));
}

// ------------------------------------------------------------------------------------------------ reading order

/** Single column, or two columns split at the best gutter with full-width spans (titles, figures) breaking the flow. */
function orderLines(lines: Line[], pageW: number, yTol: number): Line[] {
  const topDown = (a: Line, b: Line) => b.y - a.y || a.x0 - b.x0 || a.sourceIndex - b.sourceIndex;
  const single = () => lines.slice().sort(topDown).map((l) => { l.flowGroup = "single"; return l; });
  if (!pageW || lines.length < 8) return single();
  const eligible = lines.filter((l) => l.text.length >= 10 && l.x1 - l.x0 > pageW * 0.12 && l.x1 - l.x0 < pageW * 0.62);
  if (eligible.length < 8) return single();

  let best: { split: number; score: number } | null = null;
  const gutterPad = Math.max(4, pageW * 0.012);
  for (let ratio = 0.3; ratio <= 0.7; ratio += 0.02) {
    const split = pageW * ratio;
    const left = eligible.filter((l) => l.x1 < split - gutterPad).length;
    const right = eligible.filter((l) => l.x0 > split + gutterPad).length;
    if (left < 3 || right < 3) continue;
    const coverage = (left + right) / eligible.length;
    if (coverage < 0.58) continue;
    const score = Math.min(left, right) * 3 + coverage * 4 - Math.abs(left - right) * 0.2;
    if (!best || score > best.score) best = { split, score };
  }
  if (!best) return single();

  const split = best.split;
  const spanPad = Math.max(5, pageW * 0.01);
  const spans = lines.filter((l) => l.x0 < split - spanPad && l.x1 > split + spanPad && l.x1 - l.x0 > pageW * 0.52).sort(topDown);
  const spanSet = new Set(spans);
  const bands: Line[][] = Array.from({ length: spans.length + 1 }, () => []);
  for (const line of lines) {
    if (spanSet.has(line)) continue;
    let band = 0;
    while (band < spans.length && line.y < spans[band].y - yTol) band++;
    bands[band].push(line);
  }
  const ordered: Line[] = [];
  bands.forEach((band, bi) => {
    const left: Line[] = [], right: Line[] = [];
    for (const line of band) ((line.x0 + line.x1) / 2 < split ? left : right).push(line);
    left.sort(topDown).forEach((l) => { l.flowGroup = `band-${bi}-left`; });
    right.sort(topDown).forEach((l) => { l.flowGroup = `band-${bi}-right`; });
    ordered.push(...left, ...right);
    if (bi < spans.length) { spans[bi].flowGroup = `band-${bi}-span`; ordered.push(spans[bi]); }
  });
  return ordered;
}

// ------------------------------------------------------------------------------------------------ one page of lines

export interface PageLines { lines: Line[]; medH: number; heightHist: Map<number, number> }

export function pageLines(page: PageInput, running: Set<string>): PageLines {
  const runs = toRuns(page.items);
  if (!runs.length) return { lines: [], medH: 12, heightHist: new Map() };
  const medRunH = median(runs.map((r) => r.h), 10);
  const yTol = Math.max(1.5, Math.min(6, medRunH * 0.3));
  const real = orderLines(groupRuns(runs, page.width, medRunH, yTol).filter((l) => l.text.length), page.width, yTol);

  let kept = real;
  if (page.height > 0) {
    const H = page.height;
    const topBand = H * 0.925, botBand = H * 0.07, topWide = H * 0.905, botWide = H * 0.09;
    const looksRunning = (t: string) => t.length <= 64 && (/^\d{1,4}$/.test(t) || (/\d{1,4}$/.test(t) && /[A-Za-z]/.test(t) && t.length <= 56) || (/^\d{1,4}\D/.test(t) && t.length <= 56));
    kept = real.map((l) => {
      if (!(l.y >= topBand || l.y <= botBand) || l.parts.length < 2) return l;
      // A margin page number far to the right of a running title: strip just the number.
      const last = l.parts[l.parts.length - 1], prev = l.parts[l.parts.length - 2];
      if (/^\d{1,4}$/.test(last.str.trim()) && last.x - (prev.x + prev.w) > 60) {
        const rest = l.parts.slice(0, -1);
        const next = { ...l, parts: rest };
        next.spans = lineSpans(next);
        next.text = normalizeText(spansText(next.spans));
        return next;
      }
      return l;
    }).filter((l) => {
      const inBand = l.y >= topBand || l.y <= botBand, inWide = l.y >= topWide || l.y <= botWide;
      if (inWide && running.has(normKey(l.text))) return false;
      // What is set another way than the page comes below its foot (upright.ts): of that, only a bare number is a page's.
      if (inBand && (l.y >= 0 ? looksRunning(l.text) : /^\d{1,4}$/.test(l.text))) return false;
      return l.text.length > 0;
    });
  }
  const heightHist = new Map<number, number>();
  for (const l of kept) heightHist.set(Math.round(l.h), (heightHist.get(Math.round(l.h)) ?? 0) + Math.max(1, l.text.length));
  return { lines: kept, medH: median(kept.map((l) => l.h), 12), heightHist };
}

// ------------------------------------------------------------------------------------------------ lines -> blocks

type Draft =
  | { type: "heading"; level: 1 | 2 | 3; spans: Span[]; scale: number }
  | { type: "paragraph"; spans: Span[] }
  | { type: "small"; spans: Span[]; scale: number }
  | { type: "list"; ordered: boolean; items: Span[][]; numbers?: number[] }
  | { type: "code"; code: string }
  | { type: "quote"; spans: Span[] }
  | { type: "equation"; text: string }
  | { type: "table"; rows: { header: boolean; spans: Span[] }[][] };

const CODE_KW = /^(?:def |class |return\b|import |from \w|for \w|while |if |elif |else:|try:|except|finally:|with |async |await |yield |lambda |print\(|raise |assert |@\w|#include|public |private |protected |static |void |func |fn |let |const |var |package |select\b|insert\b|update\b|delete\b|create\b|alter\b|drop\b|#!\/|\$\s|>\s)/i;

/** Most of those words begin ordinary sentences too: "For two years the field…", "If rain is late…". Outside a code font, a line this long
 *  with nothing in it that only code has is read as prose. SQL in capitals keeps its place. */
const readsAsProse = (t: string, words: number): boolean => words >= 6 && !/^(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/.test(t) && !/^[@#$>]/.test(t) && !/[={}`]|\w[([]|->|=>|[;:{]\s*$|\w_\w/.test(t);

/** The paragraph/list/code/table state machine. */
export function linesToDrafts(lines: Line[], bodyH: number): Draft[] {
  const out: Draft[] = [];
  let para: Span[][] = [], paraRole: "p" | "h1" | "h2" | "h3" = "p", paraScale = 1;
  let listItems: Span[][] = [], listNumbers: number[] = [], listOrdered = false, listIndent: number | null = null, listFlow: string | null = null;
  let codeBlock: Line[] = [];

  const sizeScale = (h: number, heading: boolean) => {
    const r = h / bodyH;
    return Math.round((heading ? Math.max(1.12, Math.min(1.85, r)) : Math.max(0.78, Math.min(1.12, r))) * 100) / 100;
  };
  const closeList = () => {
    if (listItems.length) out.push({
      type: "list", ordered: listOrdered, items: listItems,
      ...(listNumbers.some((n, i) => n !== i + 1) ? { numbers: listNumbers } : {}),
    });
    listItems = []; listNumbers = []; listIndent = null; listFlow = null;
  };
  const flushPara = () => {
    if (!para.length) return;
    const spans = para.reduce<Span[]>((acc, s) => joinSpans(acc, s), []);
    const role = paraRole, scale = paraScale;
    para = []; paraRole = "p"; paraScale = 1;
    if (!spans.length) return;
    if (role !== "p") out.push({ type: "heading", level: Number(role[1]) as 1 | 2 | 3, spans, scale: sizeScale(scale * bodyH, true) });
    else if (scale < 0.92) out.push({ type: "small", spans, scale: sizeScale(scale * bodyH, false) });
    else out.push({ type: "paragraph", spans });
  };
  const flushCode = () => {
    if (!codeBlock.length) return;
    flushPara(); closeList();
    const minX = Math.min(...codeBlock.map((l) => l.x0));
    const xs = [...new Set(codeBlock.map((l) => Math.round(l.x0)))].sort((a, b) => a - b);
    let unit = Infinity;
    for (let i = 1; i < xs.length; i++) unit = Math.min(unit, xs[i] - xs[i - 1]);
    if (!(finite(unit) && unit >= 6)) unit = 18;
    out.push({ type: "code", code: codeBlock.map((l) => "  ".repeat(Math.max(0, Math.round((l.x0 - minX) / unit))) + l.text).join("\n") });
    codeBlock = [];
  };

  const roleOf = (ln: Line): "p" | "h1" | "h2" | "h3" => {
    const text = ln.text.trim();
    const words = text.split(/\s+/).filter(Boolean);
    const ratio = ln.h / bodyH;
    const shortish = text.length <= 100 && words.length <= 16;
    const compact = text.length <= 68 && words.length <= 11;
    const sentenceLike = /[.;,]$/.test(text) || (words.length > 10 && /[.!?]$/.test(text));
    const numbered = /^(?:\d+(?:\.\d+){1,3}|[IVXLCDM]{1,6}[.)])\s+\S/i.test(text);
    const labelled = /^(?:chapter|part|section|appendix)\b/i.test(text);
    const structural = ln.bold || ln.smallcaps || numbered || labelled;
    if (!shortish) return "p";
    if (ratio >= 1.85) return "h1";
    if (ratio >= 1.45 && !sentenceLike) return "h2";
    if (ratio >= 1.18 && !sentenceLike && (structural || (ln.sans && ratio >= 1.28))) return "h3";
    if (compact && !sentenceLike && (numbered || labelled || (ln.bold && ln.smallcaps))) return "h3";
    return "p";
  };

  const looksCode = (ln: Line): boolean => {
    const t = ln.text.trim();
    if (!t || t.length > 160) return false;
    const words = t.split(/\s+/);
    if (/[.!?]$/.test(t) && words.length > 6) return false;
    if (!ln.mono && /[\^∑∫√≤≥±≈≠∞∂∇∆∈∉⊂⊆]/.test(t)) return false;
    if (/[A-Za-z].*\s\d{1,4}$/.test(t) && words.length <= 12 && !/[(){}=;]/.test(t)) return false; // table-of-contents entry
    if (/^\d{1,3}\s+[A-Z][a-z]/.test(t) && !/[(){}=;]/.test(t)) return false;
    if (/:$/.test(t) && !/[(){}=;[\]]|->|=>/.test(t) && words.length <= 8) return false;
    if (ln.mono && words.length <= 18) return true;
    if (CODE_KW.test(t) && (ln.mono || !readsAsProse(t, words.length))) return true;
    if (/^<\/?[A-Za-z][^>]*>$/.test(t) || /^\s*["'][^"']+["']\s*:\s*.+[,}]?$/.test(t)) return true;
    const ops = /(\w+\s*=\s*\w|\w+\([^)]*\)|=>|->|::|\{\s*$|\}\s*$|;\s*$|:\s*$)/.test(t);
    const sentence = /[a-z], [a-z]/.test(t) || /\b(the|and|that|with|this|which|for the|of the|to be)\b/i.test(t);
    return ops && !sentence && words.length <= 12;
  };
  const continuesCode = (ln: Line): boolean => {
    const t = ln.text.trim();
    if (!t || t.length > 160) return false;
    const words = t.split(/\s+/);
    if (/[.!?]$/.test(t) && words.length > 7) return false;
    if (ln.mono) return true;
    if (/[=(){}[\];:<>|`]|->|=>|\bself\b|\breturn\b|\bimport\b/.test(t)) return true;
    return words.length <= 6;
  };
  const looksEquation = (ln: Line): boolean => {
    const t = ln.text.trim();
    if (!t || t.length > 180 || roleOf(ln) !== "p" || ln.mono) return false;
    const words = t.split(/\s+/).filter(Boolean);
    return /[=∑∫√≤≥±≈≠∞∂∇∆∈∉⊂⊆→←↔×÷]/.test(t) && (words.length <= 12 || !/\b(?:the|and|that|this|which|because|therefore|where|when|with)\b/i.test(t));
  };
  const isQuote = (ln: Line) => /^(?:>|❝|❞|“)/.test(ln.text.trim());

  const baselineRow = (start: number) => {
    const first = lines[start];
    const cells = [first];
    let next = start + 1;
    const tol = Math.max(2, bodyH * 0.38);
    while (next < lines.length && lines[next].flowGroup === first.flowGroup && Math.abs(lines[next].y - first.y) <= tol) cells.push(lines[next++]);
    return { cells, next };
  };
  const tableAt = (start: number) => {
    const first = baselineRow(start);
    if (first.cells.length < 2 || first.cells.length > 6 || first.cells.some((c) => c.mono || c.text.length > 90)) return null;
    const rows = [first.cells];
    const baseXs = first.cells.map((c) => c.x0);
    let next = first.next, prevY = first.cells[0].y;
    while (next < lines.length && rows.length < 20) {
      const row = baselineRow(next);
      if (row.cells.length !== baseXs.length || row.cells.some((c) => c.mono || c.text.length > 120)) break;
      if (Math.abs(prevY - row.cells[0].y) > bodyH * 2.2) break;
      if (!row.cells.every((c, i) => Math.abs(c.x0 - baseXs[i]) <= bodyH * 4.5)) break;
      rows.push(row.cells);
      prevY = row.cells[0].y;
      next = row.next;
    }
    return rows.length >= 2 ? { rows, next } : null;
  };

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i], prev = lines[i - 1], next = lines[i + 1];
    const table = tableAt(i);
    if (table) {
      flushCode(); flushPara(); closeList();
      const head = table.rows[0];
      const hasHeader = head.filter((c) => c.bold).length >= Math.ceil(head.length / 2);
      out.push({ type: "table", rows: table.rows.map((row, ri) => row.map((c) => ({ header: hasHeader && ri === 0, spans: c.spans }))) });
      i = table.next - 1;
      continue;
    }

    let isCode: boolean;
    if (codeBlock.length) {
      const gap = prev && prev.flowGroup === ln.flowGroup ? Math.abs(prev.y - ln.y) : Infinity;
      isCode = gap <= bodyH * 4 && (looksCode(ln) || continuesCode(ln));
    } else {
      const nextCode = !!next && next.flowGroup === ln.flowGroup && (looksCode(next) || continuesCode(next));
      const prevCode = !!prev && prev.flowGroup === ln.flowGroup && (looksCode(prev) || continuesCode(prev));
      isCode = looksCode(ln) && (nextCode || prevCode);
    }
    if (isCode) { flushPara(); closeList(); codeBlock.push(ln); continue; }
    flushCode();

    if (isQuote(ln)) {
      flushPara(); closeList();
      let spans = ln.spans, q = i + 1;
      while (q < lines.length && lines[q].flowGroup === ln.flowGroup && isQuote(lines[q])) { spans = joinSpans(spans, lines[q].spans); q++; }
      out.push({ type: "quote", spans });
      i = q - 1;
      continue;
    }
    if (looksEquation(ln)) { flushPara(); closeList(); out.push({ type: "equation", text: ln.text }); continue; }

    const role = roleOf(ln), heading = role !== "p";
    const bulletM = BULLET_RE.exec(ln.text), numM = NUM_RE.exec(ln.text);
    const isList = !!(bulletM || numM);

    if (prev) {
      const flowChange = prev.flowGroup !== ln.flowGroup;
      const gap = flowChange ? Infinity : Math.abs(prev.y - ln.y);
      // Measured in its own size where the text is larger than the body: a two-line lead stands further apart and is one paragraph.
      const bigGap = flowChange || gap > (heading ? bodyH : Math.max(bodyH, Math.min(prev.h, ln.h))) * 1.8;
      const roleChange = para.length > 0 && (paraRole !== "p") !== heading;
      const sizeShift = !heading && para.length > 0 && Math.abs(ln.h - paraScale * bodyH) > bodyH * 0.18;
      if ((bigGap || roleChange || sizeShift) && !isList) flushPara();
    }

    if (isList) {
      flushPara();
      const ordered = !!numM;
      if (listItems.length && listOrdered !== ordered) closeList();
      listOrdered = ordered; listIndent = ln.x0; listFlow = ln.flowGroup;
      if (numM) listNumbers.push(Number.parseInt(numM[1], 10));
      listItems.push(stripMarker(ln.spans, ordered ? NUM_RE : BULLET_RE));
      continue;
    } else if (listItems.length) {
      const sameFlow = ln.flowGroup === listFlow;
      const gap = prev && sameFlow ? Math.abs(prev.y - ln.y) : Infinity;
      if (sameFlow && role === "p" && gap <= bodyH * 1.7 && listIndent !== null && ln.x0 >= listIndent + bodyH * 0.35) {
        listItems[listItems.length - 1] = joinSpans(listItems[listItems.length - 1], ln.spans);
        continue;
      }
      closeList();
    }

    if (!para.length) { paraRole = role; paraScale = ln.h / bodyH; }
    else if ((paraRole !== "p") !== heading) { flushPara(); paraRole = role; paraScale = ln.h / bodyH; }
    para.push(ln.spans);
  }
  flushCode(); flushPara(); closeList();
  return out;
}

function draftText(d: Draft): string {
  switch (d.type) {
    case "heading": case "paragraph": case "small": case "quote": return normalizeText(spansText(d.spans));
    case "list": return d.items.map((it, i) => `${d.ordered ? `${d.numbers?.[i] ?? i + 1}.` : "•"} ${normalizeText(spansText(it))}`).join("\n");
    case "code": return d.code;
    case "equation": return d.text;
    case "table": return d.rows.map((r) => r.map((c) => normalizeText(spansText(c.spans))).join(" | ")).join("\n");
  }
}

// ------------------------------------------------------------------------------------------------ the document

/** Most common (text-weighted) line height of the whole document: what "body text" means for relative sizing. */
function documentBodyHeight(hists: Map<number, number>[]): number {
  const total = new Map<number, number>();
  for (const h of hists) for (const [k, v] of h) total.set(k, (total.get(k) ?? 0) + v);
  let best = 12, weight = -1;
  for (const [k, v] of total) if (v > weight) { best = k; weight = v; }
  return best || 12;
}

export function buildModel(pages: PageInput[]): ReadingModel {
  const running = runningSetOf(pages);
  const prepared = pages.map((page) => ({ page, ...pageLines(page, running) }));
  const bodyHeight = documentBodyHeight(prepared.map((p) => p.heightHist));
  const modelPages: ModelPage[] = prepared.map(({ page, lines }) => {
    const blocks = linesToDrafts(lines, bodyHeight).map((d, ordinal): Block => {
      const text = draftText(d);
      // Existing citations still name this list. Keep its old identity even when its displayed numbers are corrected.
      const idText = d.type === "list" && d.numbers ? draftText({ ...d, numbers: undefined }) : text;
      const id = `p${page.pageNumber}-b${ordinal}-${stableHash(`${d.type}:${idText.toLowerCase()}`)}`;
      return { ...d, id, page: page.pageNumber, ordinal, text } as Block;
    });
    return { pageNumber: page.pageNumber, label: page.label || String(page.pageNumber), hasImages: !!page.hasImages, blocks, text: blocks.map((b) => b.text).filter(Boolean).join("\n") };
  });
  const blocks = modelPages.flatMap((p) => p.blocks);
  return {
    version: MODEL_VERSION,
    bodyHeight,
    pages: modelPages,
    blocks,
    headings: blocks.flatMap((b) => (b.type === "heading" ? [{ id: b.id, page: b.page, level: b.level, text: b.text }] : [])),
    text: modelPages.map((p) => p.text).filter(Boolean).join("\n\n"),
    textLength: blocks.reduce((n, b) => n + b.text.length, 0),
  };
}
