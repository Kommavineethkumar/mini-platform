// "Save page to read later": the Browser's own reading of a page (core/reader.ts) turned into what the Articles app keeps. Pure.
//
// The shapes are Articles' own (`Block` in apps/articles/src/core/types.ts); articleBlocks.test.ts checks that the two still agree.
// Everything here is words, http(s) addresses and pictures already drawn as data: addresses, never HTML.
import type { Article, Block as ReaderBlock } from "./reader";
import type { TextLink } from "./readerLinks";
import { isWebUrl } from "./url";

export interface SavedSpan { text: string; a?: string }
export type SavedBlock =
  | { t: "h"; level: 2 | 3 | 4; spans: SavedSpan[] }
  | { t: "p"; spans: SavedSpan[] }
  | { t: "quote"; spans: SavedSpan[] }
  | { t: "li"; spans: SavedSpan[]; ordered: boolean; n?: number; depth: number }
  | { t: "code"; text: string }
  | { t: "table"; head: boolean; rows: string[][] }
  | { t: "img"; src: string; alt: string; caption?: string; w?: number; h?: number; pic?: number };

export interface SavedArticle {
  blocks: SavedBlock[];
  /** The pictures drawn here, each with its number `n`, from 1: it belongs to the block with `pic: n`. A number without one is a picture its site would not let the page give up; Articles gets it from its address. */
  pictures: { n: number; src: string }[];
  /** How many pictures the article has, kept or not. */
  picturesFound: number;
  /** The page was longer than Articles keeps, so only its first part is here. */
  cut: boolean;
}

/** Articles keeps a page's text in one storage value of 1 MB, and each picture in another (its LIMITS.blocks and LIMITS.picture). */
export const SAVED_LIMITS = { blocks: 4000, bytes: 900_000, code: 200_000, picture: 900_000, pictures: 60 };

const bytes = new TextEncoder();
const sizeOf = (b: SavedBlock) => bytes.encode(JSON.stringify(b)).length + 1;

/** A block's text as runs, cut where its links start and end, with each footnote's number put back where it was referenced. */
export function spansOf(text: string, links: readonly TextLink[] = [], refs: readonly { at: number; label: string }[] = []): SavedSpan[] {
  const out: SavedSpan[] = [];
  const add = (t: string, a?: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last.a === a) last.text += t; else out.push(a ? { text: t, a } : { text: t });
  };
  const marks = refs.filter((r) => r.label).sort((x, y) => x.at - y.at);
  let pos = 0, k = 0;
  const mark = () => { for (let m = marks[k]; m && m.at <= pos; m = marks[++k]) add(`[${m.label}]`); };
  const plainTo = (to: number) => {
    mark();
    for (let m = marks[k]; m && m.at < to; m = marks[k]) { add(text.slice(pos, m.at)); pos = m.at; mark(); }
    add(text.slice(pos, to));
    pos = Math.max(pos, to);
  };
  for (const l of [...links].sort((x, y) => x.start - y.start)) {
    if (l.start < pos || l.end <= l.start || l.end > text.length || !isWebUrl(l.url)) continue;
    plainTo(l.start);
    mark();
    add(text.slice(l.start, l.end), l.url); // a footnote referenced inside a link follows it
    pos = l.end;
  }
  plainTo(text.length);
  mark();
  return out;
}

/** The picture's own address, when it has one on the web. */
function pictureAddress(from: string | undefined, page: string): string | null {
  if (!from?.trim()) return null;
  try { const u = new URL(from.trim(), page).href; return isWebUrl(u) ? u : null; } catch { return null; }
}

const level = (n: number): 2 | 3 | 4 => (n <= 2 ? 2 : n === 3 ? 3 : 4);

/** `article`: read with `typeset` (figures and notes), `tables` and `links`, its pictures drawn (`withFigures`). `page`: its address. */
export function articleBlocks(article: Pick<Article, "blocks" | "notes">, page: string): SavedArticle {
  const label = new Map((article.notes ?? []).map((n) => [n.id, n.label]));
  const spans = (b: Exclude<ReaderBlock, { t: "code" }>) =>
    spansOf(b.text, b.links, (b.refs ?? []).map((r) => ({ at: r.at, label: label.get(r.note) ?? "" })));
  const blocks: SavedBlock[] = [], pictures: { n: number; src: string }[] = [];
  let picturesFound = 0, numbered = 0, place = 0, used = 0, cut = false;
  const add = (b: SavedBlock) => {
    const size = sizeOf(b);
    if (cut || blocks.length >= SAVED_LIMITS.blocks || used + size > SAVED_LIMITS.bytes) { cut = true; return false; }
    used += size;
    blocks.push(b);
    return true;
  };
  for (const b of article.blocks) {
    if (b.t !== "li") place = 0;
    if (b.t === "h") add({ t: "h", level: level(b.level), spans: spans(b) });
    else if (b.t === "p" || b.t === "quote") add({ t: b.t, spans: spans(b) });
    else if (b.t === "li") {
      place = b.listStart ? 1 : place + 1;
      add({ t: "li", spans: spans(b), ordered: b.ordered, ...(b.ordered ? { n: place } : {}), depth: 0 });
    } else if (b.t === "code") {
      add({ t: "code", text: b.text.slice(0, SAVED_LIMITS.code) });
      if (b.text.length > SAVED_LIMITS.code) cut = true;
    } else if (b.t === "table") add({ t: "table", head: b.head, rows: b.rows });
    else {
      picturesFound++;
      const kept = b.src && b.src.length <= SAVED_LIMITS.picture ? b.src : undefined;
      const from = pictureAddress(b.from, page);
      // Neither the picture nor an address to find it at: only its caption can be read.
      if (!kept && !from) { if (b.text) add({ t: "p", spans: spans(b) }); continue; }
      const n = numbered < SAVED_LIMITS.pictures ? numbered + 1 : undefined;
      const added = add({
        t: "img", src: from ?? page, alt: b.alt, ...(b.text ? { caption: b.text } : {}), ...(b.w && b.h ? { w: b.w, h: b.h } : {}),
        ...(n ? { pic: n } : {}),
      });
      if (added && n) { numbered = n; if (kept) pictures.push({ n, src: kept }); }
    }
  }
  const notes = (article.notes ?? []).filter((n) => n.text);
  if (notes.length) {
    add({ t: "h", level: 2, spans: [{ text: "Notes" }] });
    for (const n of notes) add({ t: "p", spans: [{ text: n.label ? `[${n.label}] ${n.text}` : n.text }] });
  }
  return { blocks, pictures, picturesFound, cut };
}
