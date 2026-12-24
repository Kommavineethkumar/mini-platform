// "Put on a board" for words and pages from any app (the intents `share.text` and `share.url`; docs/design/cross-app-flow.md,
// "Words and pages from any app"). It lands as Creative's and Builder's hand-offs do (handoff.ts): to the right of what is on the
// board, selected, one step of Undo, with the notice that says where it came from. Words become a heading with a sticky note per
// list item or short paragraph and a text box per long one; a heading inside them becomes a frame. A page becomes one card.
// What came is untrusted words (the kit's sentIn.ts reads them); this file only lays them out.
import { sentOutline, webAddress, type SentIn } from "@mini/kit";
import {
  cut, FRAME_GAP, GAP, HEAD_GAP, HEAD_MIN_W, META_MAX_W, NOTE_MIN, NOTE_W, placeParts, sentLine, textHeight, TITLE_GAP, type ArrivalPart, type ArrivalResult, type ArrivalTarget, type CanvasBack, type Outline,
} from "./handoff";
import type { Doc, Shape, ShapeId } from "./model";
import { quoteStickyHeight } from "./seams";
import { TEXT_SIZE } from "./textLayout";

/** What one send puts down at most; the rest is counted and said, never silently dropped. */
export const SENT_BOARD = { sections: 8, things: 100, note: 600, long: 2000, noteFrom: 220 } as const;
/** How wide a long paragraph and a page's card are. */
const LONG_W = 480, PAGE_W = 320, PAGE_MIN = 140;

interface Thing { text: string; long: boolean }
interface Group { title?: string; things: Thing[] }
export interface SentBoard {
  title: string;
  /** The words, by section; a section with no title stands under the heading without a frame. */
  groups: Group[];
  /** A page: the one card it becomes. */
  page?: { text: string; url: string };
  /** How many items and paragraphs did not fit. */
  left: number;
}

/** What `sent` puts on a board. `name` is the sending app's, for a send with no title of its own. */
export function readSentBoard(sent: SentIn, name: string): SentBoard {
  if (sent.kind === "page" && sent.url) {
    const where = shortAddress(sent.url);
    const text = [sent.title, ...(sent.title === where ? [] : [where])].join("\n") + (sent.text ? `\n\n${cut(sent.text, 300)}` : "");
    return { title: sent.title, groups: [], page: { text, url: sent.url }, left: 0 };
  }
  const o = sentOutline(sent, `Text from ${name}`);
  let left = 0, room: number = SENT_BOARD.things;
  const groups: Group[] = [];
  for (const s of o.sections) {
    const keep = groups.length < SENT_BOARD.sections ? Math.min(room, s.parts.length) : 0;
    left += s.parts.length - keep;
    room -= keep;
    if (!keep) continue;
    groups.push({
      ...(s.title ? { title: s.title } : {}),
      things: s.parts.slice(0, keep).map((p) => {
        const long = !p.item && p.text.length > SENT_BOARD.noteFrom;
        return { text: cut(p.done ? `Done: ${p.text}` : p.text, long ? SENT_BOARD.long : SENT_BOARD.note), long };
      }),
    });
  }
  return { title: o.title, groups, left };
}

/** An address as a person reads it: the site and the start of the path, no scheme and nothing after a "?". */
function shortAddress(url: string): string {
  try { const u = new URL(url); return cut(`${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : decode(u.pathname)}`, 34); } catch { return ""; }
}
const decode = (s: string): string => { try { return decodeURIComponent(s).replace(/\s+/g, " "); } catch { return s; } };

/** How many shapes it adds, for the board's limit. */
export const sentSize = (b: SentBoard): number => (b.page ? 1 : 2 + b.groups.reduce((n, g) => n + (g.title ? 1 : 0) + g.things.length, 0));

/** Notes in rows of `cols`, each long paragraph a text box across: laid out from 0, 0, in the order they were written. */
function stack(things: readonly Thing[], cols: number): { parts: ArrivalPart[]; w: number; h: number } {
  const parts: ArrivalPart[] = [];
  const longW = Math.max(LONG_W, cols * NOTE_W + (cols - 1) * GAP);
  let y = 0, w = 0, row: Thing[] = [];
  const flush = () => {
    if (!row.length) return;
    const heights = row.map((t) => quoteStickyHeight(t.text, NOTE_W, NOTE_MIN, TEXT_SIZE));
    for (const [i, t] of row.entries()) parts.push({ kind: "sticky", x: i * (NOTE_W + GAP), y, w: NOTE_W, h: heights[i] ?? NOTE_MIN, text: t.text });
    w = Math.max(w, row.length * (NOTE_W + GAP) - GAP);
    y += Math.max(...heights) + GAP;
    row = [];
  };
  for (const t of things) {
    if (!t.long) { row.push(t); if (row.length === cols) flush(); continue; }
    flush();
    const h = textHeight(t.text, longW);
    parts.push({ kind: "text", x: 0, y, w: longW, h, text: t.text });
    w = Math.max(w, longW);
    y += h + GAP;
  }
  flush();
  return { parts, w, h: Math.max(0, y - GAP) };
}

const looseCols = (n: number) => (n <= 4 ? Math.max(1, n) : Math.min(6, Math.ceil(Math.sqrt(n * 1.5))));
const frameCols = (n: number) => (n > 20 ? 3 : n > 6 ? 2 : 1);

export type SentResult = ArrivalResult & { texts: number };

/** The create ops: the heading and the line under it, then what has no heading of its own, then a frame per headed section side by side. */
export function sentBoardOps(b: SentBoard, t: Omit<ArrivalTarget, "source">, name: string, at: number): SentResult {
  if (b.page) {
    const h = quoteStickyHeight(b.page.text, PAGE_W, PAGE_MIN, TEXT_SIZE);
    const card: ArrivalPart = { kind: "rect", x: 0, y: 0, w: PAGE_W, h, text: b.page.text, fill: "neutral", stroke: "neutral", page: b.page.url };
    return { ...placeParts([card], { w: PAGE_W, h }, t), frames: 0, notes: 0, texts: 0 };
  }
  const body: ArrivalPart[] = [];
  let x = 0, tallest = 0, wide = 0, frames = 0;
  const loose = b.groups.filter((g) => !g.title), framed = b.groups.filter((g) => g.title);
  let top = 0;
  for (const g of loose) {
    const s = stack(g.things, looseCols(g.things.length));
    for (const p of s.parts) body.push({ ...p, y: p.y + top });
    top += s.h; wide = Math.max(wide, s.w);
  }
  if (loose.length && framed.length) top += HEAD_GAP;
  for (const g of framed) {
    const s = stack(g.things, frameCols(g.things.length));
    const w = s.w + 2 * GAP, h = Math.max(NOTE_MIN, s.h) + 2 * GAP + 8, frame = body.length;
    body.push({ kind: "frame", x, y: top, w, h, text: g.title ?? "" });
    for (const p of s.parts) body.push({ ...p, x: p.x + GAP, y: p.y + GAP + 8, in: frame });
    x += w + FRAME_GAP; tallest = Math.max(tallest, h); frames++;
  }
  wide = Math.max(wide, x - FRAME_GAP);
  const width = Math.max(HEAD_MIN_W, wide), source = sentLine(name, at), metaW = Math.min(width, META_MAX_W);
  const titleH = textHeight(b.title, width), metaH = textHeight(source, metaW);
  const headH = titleH + TITLE_GAP + metaH + (loose.length ? GAP : framed.length ? HEAD_GAP : 0);
  const parts: ArrivalPart[] = [
    { kind: "text", x: 0, y: 0, w: width, h: titleH, text: b.title }, { kind: "text", x: 0, y: titleH + TITLE_GAP, w: metaW, h: metaH, text: source },
    ...body.map((p) => (p.in === undefined ? { ...p, y: p.y + headH } : { ...p, in: p.in + 2 })),
  ];
  const things = b.groups.flatMap((g) => g.things), texts = things.filter((n) => n.long).length;
  return { ...placeParts(parts, { w: width, h: headH + top + tallest }, t), frames, notes: things.length - texts, texts };
}

/** The notice's second line: what is on the board now, and what did not fit. */
export function sentSentence(b: SentBoard, r: SentResult): string {
  if (b.page) return "A card for this page is on the board.";
  const many = (n: number, one: string, more = `${one}s`) => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${more}`]);
  const all = [...many(r.frames, "frame"), ...many(r.notes, "sticky note"), ...many(r.texts, "text box", "text boxes")], last = all.pop();
  const what = all.length ? `${all.join(", ")} and ${last}` : (last ?? "");
  if (!what) return "Its title is on the board. Nothing else was sent.";
  const one = r.frames + r.notes + r.texts === 1;
  return `${what} ${one ? "is" : "are"} on the board.${b.left ? ` ${b.left} more did not fit.` : ""}`;
}

/** What a send cannot be used for, in words. */
export const sentProblem = (reason: "empty" | "link", name: string): string =>
  reason === "link" ? `Canvas takes web pages only, so what ${name} sent was not added.` : `There were no words in what ${name} sent, so the board is as it was.`;

// ------------------------------------------------------------------ Send to… (leaving)

export type Share = { data: { title: string; back?: { view: "main"; params: CanvasBack } } & ({ text: string } | { url: string }) } & { intent: "share.text" | "share.url" };
/**
 * What Send to… sends for a selection: its words in reading order, one list item each (a single one as it is), named as Make an app
 * from this names them; or, for one page's card, the page. Null when nothing on it can be sent.
 */
export function shareOf(o: Outline | null, back: CanvasBack | null, page?: PageWay): Share | null {
  const way = back ? { back: { view: "main" as const, params: back } } : {};
  if (page) return { intent: "share.url", data: { url: page.url, title: cut(page.title, 120), ...way } };
  if (!o || (!o.items.length && !o.title)) return null;
  const [only] = o.items;
  const text = o.items.length > 1 ? o.items.map((i) => `- ${i}`).join("\n") : (only ?? o.title);
  return { intent: "share.text", data: { text, title: o.title, ...way } };
}

// ------------------------------------------------------------------ a page's card on the board

/** The web address a card stands for, or null. A teammate's app may have written it, so it is checked as a new one is. */
export function pageOf(s: Shape | undefined): string | null {
  return s && s.kind !== "connector" && "page" in s ? (webAddress(s.page)?.url ?? null) : null;
}
export interface PageWay { shape: ShapeId; url: string; title: string }
/** The selected cards that stand for a page, at most `max`. */
export function pageWays(doc: Doc, ids: readonly ShapeId[], max = 4): PageWay[] {
  const out: PageWay[] = [];
  for (const id of ids) {
    const s = doc.get(id), url = pageOf(s);
    if (!url || out.length >= max) continue;
    out.push({ shape: id, url, title: (s && "text" in s && typeof s.text === "string" ? s.text : "").split("\n")[0] || url });
  }
  return out;
}
