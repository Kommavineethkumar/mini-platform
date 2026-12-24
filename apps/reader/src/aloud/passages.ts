// Read aloud (Labs): what is spoken, one page at a time. A page's blocks, in the reading model's own order (running heads,
// feet and page numbers are already out of it), are cut into sentences short enough for a speech engine. Each passage keeps
// where its words stand in their block, so they can be marked while they are spoken. Pure: no DOM, no SDK.
import { isPageNumber, sentencesOf } from "../labs/units";
import { squashedText } from "../labs/passage";
import type { Block, ModelPage } from "../reading/model";
import { PROBE, type Spot } from "./spot";

export interface Passage {
  page: number;
  blockId: string;
  /** Where the words stand in the block's `text`. */
  start: number;
  end: number;
  /** For a list, which of its items; the words then stand in that item. */
  item?: number;
  /** What is handed to the voice. */
  say: string;
}

/** The most one utterance holds, in the weight of a Latin letter. Engines cut or stall on long ones. */
export const PASSAGE_MAX = 200;
/** Scripts written without spaces take about three times as long to say, letter for letter. */
const DENSE = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
export const weight = (text: string): number => text.length + 2 * (text.match(DENSE)?.length ?? 0);

/** Where a sentence that is too long may be cut, the best places first. */
const CUTS = [/[;:。！？；]["'”’)\]」』]*\s*/g, /[,،、，—–]\s*/g, /\s+/g];
/** Sentence ends of scripts that put no space after them. */
const DENSE_END = /[。！？｡।॥؟۔]["'”’)\]」』）]*\s*/g;

/** `[start, end)` cut into pieces that are short enough to say in one go. */
function pieces(text: string, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  let from = start;
  // Only as much as can matter is weighed: a page can be one endless sentence, and weighing the rest of it each time holds the window.
  while (weight(text.slice(from, Math.min(end, from + PASSAGE_MAX + 1))) > PASSAGE_MAX) {
    let room = 0, to = from;
    while (to < end && room < PASSAGE_MAX) room += weight(text[to++] as string);
    const part = text.slice(from, to);
    let at = 0;
    for (const cut of CUTS) {
      for (const m of part.matchAll(cut)) { const e = m.index + m[0].length; if (e >= part.length * 0.4) at = e; }
      if (at) break;
    }
    // One endless word: cut it, but never between the two halves of one character.
    if (!at) at = /[\ud800-\udbff]$/.test(part) ? part.length - 1 : part.length;
    out.push([from, from + at]);
    from += at;
  }
  out.push([from, end]);
  return out;
}

/** The sentences of a stretch of text, cut again where they are too long. A number on its own ("3.2.") goes with what it numbers. */
function cutText(text: string): [number, number][] {
  const out: [number, number][] = [];
  let held = -1;
  const sentences = sentencesOf(text);
  sentences.forEach((s, i) => {
    const words = text.slice(s.start, s.end);
    if (i < sentences.length - 1 && words.length <= 8 && !/\p{L}/u.test(words)) { if (held < 0) held = s.start; return; }
    const base = held < 0 ? s.start : held;
    let from = base;
    held = -1;
    for (const m of text.slice(base, s.end).matchAll(DENSE_END)) {
      const e = base + m.index + m[0].length;
      if (e < s.end) { out.push(...pieces(text, from, e)); from = e; }
    }
    out.push(...pieces(text, from, s.end));
  });
  return out;
}

/**
 * The words as a voice should get them. Marks some engines take as orders (a tag, Apple's `[[...]]`) are taken out, so a PDF
 * can only ever be read; dots that lead to a page number and long web addresses are shortened.
 */
export function speakable(text: string): string {
  return text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: a PDF's text can hold them, and an engine may stop at one
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u00ad\u200b\ue000-\uf8ff\ufeff\ufffd]/g, "")
    .replace(/\bhttps?:\/\/(?:www\.)?([^\s/?#]+)\S*/gi, "$1")
    .replace(/[<>]|\[\[|\]\]/g, " ")
    .replace(/\s+\|\s+/g, ", ")
    .replace(/(?:[.·•_]\s?){4,}/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

const MARKER = /^(?:•|(\d+)\.)\s+/;

function ofBlock(b: Block): Passage[] {
  const out: Passage[] = [];
  const add = (start: number, end: number, more: { item?: number; number?: string } = {}) => {
    const words = speakable(b.text.slice(start, end));
    if (!/[\p{L}\p{N}]/u.test(words)) return;
    out.push({ page: b.page, blockId: b.id, start, end, say: more.number ? `${more.number}. ${words}` : words, ...(more.item === undefined ? {} : { item: more.item }) });
  };
  const text = b.text;
  if (b.type !== "list" && b.type !== "table") {
    for (const [a, z] of cutText(text)) add(a, z);
    return out;
  }
  // An item, or a row of a table, is said on its own.
  let at = 0;
  text.split("\n").forEach((line, i) => {
    const mark = b.type === "list" ? MARKER.exec(line) : null, from = at + (mark?.[0].length ?? 0);
    cutText(line.slice(from - at)).forEach(([a, z], n) => {
      add(from + a, from + z, b.type === "list" ? { item: i, number: n === 0 ? mark?.[1] : undefined } : {});
    });
    at += line.length + 1;
  });
  return out;
}

/** What is said of one page, in order. Empty for a page with no words: a blank one, or a picture. */
export function passagesOf(page: Pick<ModelPage, "blocks">): Passage[] {
  const last = page.blocks.length - 1;
  return page.blocks.flatMap((b, i) => ((i === 0 || i === last) && isPageNumber(b.text) ? [] : ofBlock(b)));
}

/** The passage the selection starts in. The page's first one when its words are not in the model (a running head). */
export function passageAt(page: Pick<ModelPage, "blocks">, passages: readonly Passage[], spot: Spot): number {
  const text = new Map(page.blocks.map((b) => [b.id, b.text]));
  let all = "";
  const starts = passages.map((p) => { const at = all.length; all += squashedText(text.get(p.blockId)?.slice(p.start, p.end) ?? ""); return at; });
  for (let probe = squashedText(spot.words).slice(0, PROBE); probe.length >= 2; probe = probe.slice(0, Math.floor(probe.length / 2))) {
    let hit = all.indexOf(probe);
    for (let n = spot.before; n > 0 && hit >= 0; n--) { const next = all.indexOf(probe, hit + 1); if (next < 0) break; hit = next; }
    if (hit < 0) continue;
    let i = 0;
    while (i + 1 < starts.length && (starts[i + 1] as number) <= hit) i++;
    return i;
  }
  return 0;
}
