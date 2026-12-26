// "Put on a board" for words and pages from any app (the intents `share.text` and `share.url`; docs/design/cross-app-flow.md,
// "Words and pages from any app"). It lands as Creative's and Builder's hand-offs do (handoff.ts): to the right of what is on the
// board, selected, one step of Undo, with the notice that says where it came from. Words become a heading with a sticky note per
// list item or short paragraph and a text box per long one; a heading inside them becomes a frame. A page becomes the card a pasted
// link does (linkCards.ts). Everything keeps where it came from (shapeSource.ts), so the button under it opens the note or page again.
// What came is untrusted words (the kit's sentIn.ts reads them); this file only lays them out.
import { sentOutline, type SentIn } from "@mini/kit";
import type { IntentDataMap } from "@mini/types";
import { parseIntentBack, parseSource, type SourceRef } from "@mini/sdk";
import { pageLine, type BoardWords } from "./boardWords";
import {
  cut, FRAME_GAP, GAP, HEAD_GAP, HEAD_MIN_W, META_MAX_W, NOTE_MIN, NOTE_W, placeParts, sentLine, textHeight, TITLE_GAP, type ArrivalPart, type ArrivalResult, type ArrivalTarget, type CanvasBack,
} from "./handoff";
import { captionOf, pictureLook, pictureSize } from "./pictures";
import type { SentPicture, SmallPicture } from "@mini/sdk/picture";
import { linkSource, linkText } from "./linkCards";
import { quoteStickyHeight } from "./seams";
import { TEXT_SIZE } from "./textLayout";

/** What one send puts down at most; the rest is counted and said, never silently dropped. */
export const SENT_BOARD = { sections: 8, things: 100, note: 600, long: 2000, noteFrom: 220 } as const;
/** How wide a long paragraph is, and a page's card: a link's (linkCards.ts), a little wider with an excerpt on it. */
const LONG_W = 480, CARD_W = 200, CARD_MIN = 88, EXCERPT_W = 240, EXCERPT = 300;

interface Thing { text: string; long: boolean }
interface Group { title?: string; things: Thing[] }
export interface SentBoard {
  title: string;
  /** The words, by section; a section with no title stands under the heading without a frame. */
  groups: Group[];
  /** A page: the one card it becomes. */
  page?: { text: string; w: number };
  /** A picture (pictures.ts): the small copy kept on the board, with its caption. */
  picture?: { copy: SmallPicture; caption: string };
  /** Where all of it came from, when the sender said. */
  source: SourceRef | null;
  /** How many items and paragraphs did not fit. */
  left: number;
}

/**
 * Where what was sent came from: the page or the PDF its data names, else the note or the chat its way back opens. The app is the
 * one the host named, so an app can only name a note in Notes as Notes. Read as every source is (`parseSource`).
 */
export function sentSource(params: unknown, title: string): SourceRef | null {
  const p = params as { from?: unknown; data?: Record<string, unknown> } | null, d = p?.data;
  if (!d || typeof d !== "object") return null;
  const named = typeof d.sourceTitle === "string" ? d.sourceTitle : title;
  if (typeof d.url === "string") return parseSource({ kind: "page", url: d.url, title: named });
  if (typeof d.path === "string") return parseSource({ kind: "document", path: d.path, page: d.page, title: named });
  const at = parseIntentBack(d.back)?.params;
  if (p?.from === "dev.mini.files" && at?.path) return parseSource({ kind: "file", path: at.path, title });
  if (p?.from === "dev.mini.reader" && at?.path) return parseSource({ kind: "document", path: at.path, page: at.page, title: named });
  if (p?.from === "dev.mini.notes" && at?.noteId) return parseSource({ kind: "note", id: at.noteId, title });
  if (p?.from === "dev.mini.agent" && at?.conversationId) return parseSource({ kind: "chat", id: at.conversationId, title });
  return null;
}

/** What `sent` puts on a board. `name` is the sending app's, for a send with no title of its own. */
export function readSentBoard(sent: SentIn, name: string, source: SourceRef | null = null): SentBoard {
  if (sent.kind === "page" && sent.url) {
    const page = linkSource({ url: sent.url, ...(sent.title === sent.site ? {} : { title: sent.title }) });
    const text = linkText(page?.kind === "page" ? page.url : sent.url, page?.title);
    return { title: page?.title ?? sent.title, groups: [], page: sent.text ? { text: `${text}\n\n${cut(sent.text, EXCERPT)}`, w: EXCERPT_W } : { text, w: CARD_W }, source: page, left: 0 };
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
  return { title: o.title, groups, source, left };
}

/** What a sent picture puts on a board: its small copy, drawn again here, and the way back to the picture itself. */
export function readSentPictureBoard(sent: SentPicture, copy: SmallPicture, source: SourceRef | null): SentBoard {
  return { title: captionOf(sent.title), groups: [], picture: { copy, caption: captionOf(sent.title) }, source, left: 0 };
}

/** How many shapes it adds, for the board's limit. */
export const sentSize = (b: SentBoard): number => (b.page || b.picture ? 1 : 2 + b.groups.reduce((n, g) => n + (g.title ? 1 : 0) + g.things.length, 0));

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
    const { text, w } = b.page, h = quoteStickyHeight(text, w, CARD_MIN, TEXT_SIZE);
    return { ...placeParts([{ kind: "sticky", x: 0, y: 0, w, h, text, fill: "neutral", stroke: "none", source: b.source }], { w, h }, t), frames: 0, notes: 0, texts: 0 };
  }
  if (b.picture) {
    const { copy, caption } = b.picture, size = pictureSize(copy, !!caption);
    return { ...placeParts([{ x: 0, y: 0, ...size, ...pictureLook(copy, caption, b.source) }], size, t), frames: 0, notes: 0, texts: 0 };
  }
  const body: ArrivalPart[] = [], from = b.source ? { source: b.source } : {};
  let x = 0, tallest = 0, wide = 0, frames = 0;
  const loose = b.groups.filter((g) => !g.title), framed = b.groups.filter((g) => g.title);
  let top = 0;
  for (const g of loose) {
    const s = stack(g.things, looseCols(g.things.length));
    for (const p of s.parts) body.push({ ...p, y: p.y + top, ...from });
    top += s.h; wide = Math.max(wide, s.w);
  }
  if (loose.length && framed.length) top += HEAD_GAP;
  for (const g of framed) {
    const s = stack(g.things, frameCols(g.things.length));
    const w = s.w + 2 * GAP, h = Math.max(NOTE_MIN, s.h) + 2 * GAP + 8, frame = body.length;
    body.push({ kind: "frame", x, y: top, w, h, text: g.title ?? "" });
    for (const p of s.parts) body.push({ ...p, x: p.x + GAP, y: p.y + GAP + 8, in: frame, ...from });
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
  if (b.page) return "1 link is on the board.";
  if (b.picture) return "The picture is on the board.";
  const many = (n: number, one: string, more = `${one}s`) => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${more}`]);
  const all = [...many(r.frames, "frame"), ...many(r.notes, "sticky note"), ...many(r.texts, "text box", "text boxes")], last = all.pop();
  const what = all.length ? `${all.join(", ")} and ${last}` : (last ?? "");
  if (!what) return "Its title is on the board. Nothing else was sent.";
  const one = r.frames + r.notes + r.texts === 1;
  return `${what} ${one ? "is" : "are"} on the board.${b.left ? ` ${b.left} more did not fit.` : ""}`;
}

/** What a send cannot be used for, in words. */
export const sentProblem = (reason: "empty" | "link" | "picture", name: string): string =>
  reason === "picture" ? `The picture ${name} sent could not be opened, so the board is as it was.` :
  reason === "link" ? `Canvas takes web pages only, so what ${name} sent was not added.` : `There were no words in what ${name} sent, so the board is as it was.`;

// ------------------------------------------------------------------ Send to… (leaving)

export type Share = { [K in "share.text" | "share.url"]: { intent: K; data: IntentDataMap[K] } }["share.text" | "share.url"];
/**
 * What Send to… sends for a selection: its words as a list (boardWords.ts, `plain`), one note's as they are, or, for one link's card,
 * the page. Null when nothing on it can be sent.
 */
export function shareOf(words: BoardWords | null, back: CanvasBack | null): Share | null {
  if (!words) return null;
  const { title, markdown, shapes, sources: [from] } = words, way = back ? { back: { view: "main" as const, params: { ...back } } } : {};
  const page = shapes === 1 && from?.source.kind === "page" && markdown.startsWith(pageLine(from.source)) ? from.source : null;
  if (page) {
    const excerpt = markdown.slice(pageLine(page).length).trim();
    return { intent: "share.url", data: { url: page.url, title: page.title ?? title, ...(excerpt ? { excerpt } : {}), ...way } };
  }
  const text = shapes === 1 && markdown.startsWith("- ") ? markdown.slice(2).replace(/\n {2}/g, "\n") : markdown || title;
  return { intent: "share.text", data: { text, title, ...way } };
}
