// Words into slides: a list of blocks (headings, text, numbers, tables) laid out down as many slides as they need. A
// heading starts a slide and is its title; what does not fit goes on to the next, under the same title. There is one
// layout and nothing to choose: the file is for editing afterwards.
//
// Pure: blocks in, slides out. Heights are worked out from the length of the text, a little generously, because the
// program that opens the file draws it with its own font.
import { solid } from "./colour";
import { isItem, tableRowHeight, WIDE, type Item, type Paragraph, type Slide, type TextRun } from "./index";

export type Block =
  /** `level` 1 and 2 start a slide; anything deeper is a line in bold. */
  | { kind: "heading"; text: string; level: number }
  | { kind: "text"; paragraphs: Paragraph[]; /** Smaller and quieter. */ quiet?: boolean }
  | { kind: "table"; head: string[]; rows: string[][]; align?: ("left" | "center" | "right" | undefined)[] }
  /** Figures side by side, each over what it counts. */
  | { kind: "numbers"; items: { value: string; label?: string }[] }
  | { kind: "bar"; label?: string; /** 0 to 1. */ share: number }
  | { kind: "rule" };

export interface FlowOptions { /** The team's colour, else the deck's own. */ accent?: string }

const EDGE = 56, TOP = 112, BOTTOM = WIDE.h - 56, WIDTH = WIDE.w - 2 * EDGE;
const BODY = 20, QUIET = 14, TABLE = 14, GAP = 12, LINE = 1.25;
const INK = "#1B1F27", MUTED = "#5F6B78", OWN = "#1F4FD1";
/** Figures on one row. */
const ACROSS = 5;
/** At most this many slides, so a file of any length still opens. */
export const MAX_SLIDES = 200;

const plain = (p: Paragraph): string => p.runs.map((r) => r.text).join("");
/** Lines a paragraph takes at `size` in `width`: an average letter is about half as wide as it is tall. */
const lines = (p: Paragraph, size: number, width: number): number =>
  plain(p).split("\n").reduce((n, l) => n + Math.max(1, Math.ceil((l.length * size * 0.52) / Math.max(1, width - (isItem(p) ? size * 1.4 * (1 + (p.level ?? 0)) : 0)))), 0);

/** A paragraph longer than `max` letters as several, cut between words; its looks stay with each piece. */
function pieces(p: Paragraph, max: number): Paragraph[] {
  if (plain(p).length <= max) return [p];
  const out: Paragraph[] = [];
  let runs: TextRun[] = [], room = max;
  const flush = () => { if (runs.length) out.push({ ...p, ...(out.length ? { bullet: false, before: 0 } : {}), runs }); runs = []; room = max; };
  for (const r of p.runs) {
    let rest = r.text;
    while (rest.length > room) {
      const at = rest.lastIndexOf(" ", room), cut = at > 0 ? at : runs.length ? 0 : room;
      if (cut) runs.push({ ...r, text: rest.slice(0, cut) });
      rest = rest.slice(cut).replace(/^ /, "");
      flush();
    }
    if (rest) { runs.push({ ...r, text: rest }); room -= rest.length; }
  }
  flush();
  return out;
}

/** The slides of these blocks. The first carries `title`; with nothing before the first heading it is a title on its own. */
export function flow(title: string, all: readonly Block[], { accent }: FlowOptions = {}): Slide[] {
  // The title again as the first heading (most notes and answers open with it) is not a second slide.
  // A note may open with its title as a plain line, which is not said twice either.
  const [head] = all, rest: readonly Block[] = head?.kind === "heading" && head.text === title ? all.slice(1)
    : head?.kind === "text" && head.paragraphs[0] && plain(head.paragraphs[0]) === title ? [...(head.paragraphs.length > 1 ? [{ ...head, paragraphs: head.paragraphs.slice(1) }] : []), ...all.slice(1)] : all;
  const blocks = rest.flatMap((b): Block[] => b.kind !== "numbers" ? [b] : Array.from({ length: Math.ceil(b.items.length / ACROSS) }, (_, i) => ({ kind: "numbers", items: b.items.slice(i * ACROSS, (i + 1) * ACROSS) })));
  const own = solid(accent) ? accent as string : OWN, slides: Slide[] = [];
  let y = TOP, name = title;
  const start = (called: string) => {
    if (slides.length >= MAX_SLIDES) return false;
    name = called; y = TOP;
    slides.push({
      title: called, showTitle: { x: EDGE, y: 36, w: WIDTH, h: 56, size: called.length > 60 ? 22 : 30, color: INK }, background: "#FFFFFF",
      items: [{ kind: "box", shape: "rect", x: 0, y: 44, w: 8, h: 40, fill: own, name: "Accent" }],
    });
    return true;
  };
  const here = (): Slide => slides[slides.length - 1] as Slide;
  /** Room for `h` more; else the next slide, under the same title. False when no more slides may be made. */
  const room = (h: number): boolean => y + h <= BOTTOM || here().items.length <= 1 || start(name);
  const add = (h: number, ...items: Item[]) => { here().items.push(...items); y += h + GAP; };

  const words = (list: Paragraph[], quiet: boolean): boolean => {
    const size = quiet ? QUIET : BODY, color = quiet ? MUTED : INK, most = Math.floor(((BOTTOM - TOP) / (size * LINE) - 1) * (WIDTH / (size * 0.52)));
    let held: Paragraph[] = [], h = 0;
    const put = () => { if (held.length) add(h, { kind: "box", shape: "rect", x: EDGE, y, w: WIDTH, h, text: { paragraphs: held, size, color } }); held = []; h = 0; };
    for (const p of list.flatMap((x) => pieces(x, most))) {
      const last = held[held.length - 1], before = !last ? 0 : size * (isItem(p) && isItem(last) ? 0.25 : 0.6), need = lines(p, size, WIDTH) * size * LINE + before;
      if (y + h + need > BOTTOM && (held.length || here().items.length > 1)) { put(); if (!start(name)) return false; }
      held.push(held.length ? { before, ...p } : p);
      h += need;
    }
    put();
    return true;
  };

  const first = blocks[0];
  if (blocks.length && !(first?.kind === "heading" && first.level <= 2)) start(title);
  else slides.push({ title, showTitle: { x: EDGE, y: 190, w: WIDTH, h: 120, size: 40, color: INK }, background: "#FFFFFF", items: [{ kind: "box", shape: "rect", x: EDGE, y: 322, w: 96, h: 6, fill: own, name: "Accent" }] });

  for (const b of blocks) {
    if (b.kind === "heading" && b.level <= 2) {
      if (!start(b.text)) break;
    } else if (b.kind === "heading") {
      if (!room(BODY * LINE * 3) || !words([{ runs: [{ text: b.text, bold: true }] }], false)) break;
      y -= GAP / 2;
    } else if (b.kind === "text") {
      if (!words(b.paragraphs, !!b.quiet)) break;
    } else if (b.kind === "numbers") {
      const h = 78, w = (WIDTH - GAP * (b.items.length - 1)) / b.items.length;
      if (!room(h)) break;
      add(h, ...b.items.flatMap((n, i): Item[] => {
        const x = EDGE + i * (w + GAP);
        return [
          { kind: "box", shape: "rect", x, y, w, h: 46, text: { paragraphs: n.value, size: n.value.length * 19 > w ? 20 : 34, bold: true, color: INK, anchor: "bottom" } },
          ...(n.label ? [{ kind: "box", shape: "rect", x, y: y + 48, w, h: 28, text: { paragraphs: n.label, size: QUIET, color: MUTED } } as const] : []),
        ];
      }));
    } else if (b.kind === "bar") {
      const h = b.label ? 34 : 12, share = Math.min(1, Math.max(0, Number.isFinite(b.share) ? b.share : 0));
      if (!room(h)) break;
      const top = y + (b.label ? 22 : 0);
      add(h, ...(b.label ? [{ kind: "box", shape: "rect", x: EDGE, y, w: WIDTH, h: 20, text: { paragraphs: b.label, size: QUIET, color: MUTED } } as const] : []),
        { kind: "box", shape: "pill", x: EDGE, y: top, w: WIDTH, h: 10, fill: "#E3E7EE" }, ...(share ? [{ kind: "box", shape: "pill", x: EDGE, y: top, w: Math.max(10, WIDTH * share), h: 10, fill: own } as const] : []));
    } else if (b.kind === "rule") {
      if (y + GAP < BOTTOM) add(1, { kind: "line", points: [{ x: EDGE, y }, { x: EDGE + WIDTH, y }], color: "#D5DAE3", width: 1 });
    } else {
      // A row is as tall as its longest cell, so a table is cut where its rows end and says its headings again.
      const cols = Math.max(1, b.head.length), cell = WIDTH / cols - 16;
      const tall = (r: string[]) => Math.max(tableRowHeight(TABLE), ...r.map((t) => lines({ runs: [{ text: t }] }, TABLE, cell) * TABLE * LINE + 8));
      let rows = b.rows, stopped = false;
      do {
        const head = tall(b.head);
        if (!room(head + (rows[0] ? tall(rows[0]) : 0))) { stopped = true; break; }
        let h = head, n = 0;
        while (n < rows.length && (n === 0 || y + h + tall(rows[n] as string[]) <= BOTTOM)) h += tall(rows[n++] as string[]);
        add(h, { kind: "table", x: EDGE, y, w: WIDTH, h, head: b.head, rows: rows.slice(0, n), size: TABLE, accent: own, ink: INK, ...(b.align ? { align: b.align } : {}) });
        rows = rows.slice(n);
        if (rows.length && !start(name)) { stopped = true; break; }
      } while (rows.length);
      if (stopped) break;
    }
  }
  return slides;
}
