// The gate in front of a saved page. Its blocks can come from another app (the Browser saves the page in front of you), so nothing
// about their shape is taken on trust: every block is made anew from the fields we know, with lengths capped and only http and https
// addresses kept. What does not fit is left out, never repaired into something the sender did not send.
import { fold } from "./text";
import { LIMITS, type Block, type Span } from "./types";
import { absolute } from "./url";

const TEXT_MAX = 100_000;
const SPANS_MAX = 2000;
const CELL_MAX = 2000;
/** storage.kv holds 1 MB in a value; what is over is the end of the page. */
const BYTES_MAX = 900_000;

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** Text as it may be stored: a string, no control characters but tab and line break, no half characters. */
const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.slice(0, max).replace(/\p{Cc}/gu, (c) => (c === "\t" || c === "\n" ? c : "")).replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "") : "";
const whole = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined);

function spansOf(v: unknown): Span[] {
  if (!Array.isArray(v)) return [];
  const out: Span[] = [];
  let left = TEXT_MAX;
  for (const raw of v.slice(0, SPANS_MAX)) {
    const s = obj(raw), t = text(s?.text, left);
    if (!s || !t) continue;
    left -= t.length;
    const a = typeof s.a === "string" ? absolute(s.a) : undefined;
    out.push({ text: t, ...(s.b === true ? { b: true } : {}), ...(s.i === true ? { i: true } : {}), ...(s.code === true ? { code: true } : {}), ...(a ? { a } : {}) });
  }
  return out.some((s) => s.text.trim()) ? out : [];
}

function blockOf(v: unknown): Block | null {
  const b = obj(v);
  if (!b) return null;
  switch (b.t) {
    case "h": case "p": case "quote": case "li": {
      const spans = spansOf(b.spans);
      if (!spans.length) return null;
      if (b.t === "h") return { t: "h", level: (whole(b.level, 2, 4) ?? 2) as 2 | 3 | 4, spans };
      if (b.t !== "li") return { t: b.t, spans };
      const n = whole(b.n, 1, 1_000_000);
      return { t: "li", spans, ordered: b.ordered === true, ...(n !== undefined ? { n } : {}), depth: whole(b.depth, 0, 8) ?? 0 };
    }
    case "code": {
      const t = text(b.text, TEXT_MAX);
      return t.trim() ? { t: "code", text: t } : null;
    }
    case "table": {
      const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 500).map((r) => (Array.isArray(r) ? r.slice(0, 40).map((c) => text(c, CELL_MAX)) : [])).filter((r) => r.length);
      return rows.length ? { t: "table", head: b.head === true, rows } : null;
    }
    case "img": {
      const src = typeof b.src === "string" ? absolute(b.src) : undefined;
      if (!src) return null;
      const caption = fold(text(b.caption, 2000)), w = whole(b.w, 1, 100_000), h = whole(b.h, 1, 100_000), pic = whole(b.pic, 0, LIMITS.picturesPerPage);
      return { t: "img", src, alt: fold(text(b.alt, 1000)), ...(caption ? { caption } : {}), ...(w ? { w } : {}), ...(h ? { h } : {}), ...(pic !== undefined ? { pic } : {}) };
    }
    case "rule": return { t: "rule" };
    default: return null;
  }
}

/** Bytes of a value as stored: UTF-8, as JSON. */
export function jsonBytes(v: unknown): number {
  const s = JSON.stringify(v) ?? "";
  let n = s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 127) n += c > 2047 && !(c >= 0xd800 && c < 0xe000) ? 2 : 1; }
  return n;
}

/** The blocks that may be kept, in order: at most LIMITS.blocks of them, and at most LIMITS.picturesPerPage kept pictures. */
export function cleanBlocks(input: unknown): Block[] {
  if (!Array.isArray(input)) return [];
  const out: Block[] = [], pics = new Set<number>();
  let bytes = 0;
  for (const raw of input) {
    if (out.length >= LIMITS.blocks) break;
    const b = blockOf(raw);
    if (!b) continue;
    if (b.t === "img" && b.pic !== undefined) {
      if (!pics.has(b.pic) && pics.size >= LIMITS.picturesPerPage) delete b.pic;
      else pics.add(b.pic);
    }
    bytes += jsonBytes(b) + 1;
    if (bytes > BYTES_MAX) break;
    out.push(b);
  }
  return out;
}

/** The numbers of the pictures these blocks wait for. */
export const pictureNumbers = (blocks: readonly Block[]): number[] => [...new Set(blocks.flatMap((b) => (b.t === "img" && b.pic !== undefined ? [b.pic] : [])))];

/** The words of a page, as plain text, a block a line. */
export const blocksText = (blocks: readonly Block[]): string =>
  blocks.map((b) => ("spans" in b ? b.spans.map((s) => s.text).join("") : b.t === "code" ? b.text : b.t === "table" ? b.rows.map((r) => r.join(" ")).join("\n") : "")).filter(Boolean).join("\n");
