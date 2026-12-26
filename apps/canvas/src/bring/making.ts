// A board made from another tool's file, shape by shape. Every reader (excalidraw.ts, drawio.ts, stickies.ts) draws through this, so the
// rules for a file nobody checked are in one place: numbers are finite and within the board, words are plain and as long as a shape
// holds, an address is kept only when it is http or https, and no more is made than one board has room for. Pure.
import { parseSource } from "@mini/sdk";
import { ROOM_MAX } from "../collab";
import { heightFor } from "../textFit";
import { textPx, type TextSize } from "../textLayout";
import { isConnector, MAX_TEXT, type BoxKind, type BoxShape, type Connector, type End, type Fill, type Head, type Mark, type ParentId, type Rect, type Route, type Shape, type ShapeId } from "../model";

/** As far from the middle as a shape may stand, and as large as one may be. */
export const FAR = 1_000_000, LARGE = 100_000;

/** A picture that is still a file inside the one that was read. It is drawn small on this device before it is on the board. */
export interface WaitingPicture { id: ShapeId; blob: Blob; /** Lines drawn by hand: without a picture there is nothing to show, so the shape goes. */ drawn?: true }

/** What a file was read as, whatever tool made it. */
export interface ReadBoard {
  /** What it is, for the person: "Excalidraw drawing". */
  what: string;
  /** What the board is called: in the file, or null to go by the file's name. */
  title: string | null;
  doc: ReadonlyMap<ShapeId, Shape>;
  pictures: readonly WaitingPicture[];
  /** What does not come along or looks different, one sentence each. */
  notes: string[];
  /** Things left out one by one, with the reason. */
  left: { text: string; reason: string }[];
}

export const amount = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
/** "1 line is…" or "3 lines are…", or nothing for none. */
export const said = (n: number, one: string, many: string): string[] => (n ? [`${n.toLocaleString("en")} ${n === 1 ? one : many}`] : []);

export const num = (v: unknown, otherwise = 0): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : otherwise;
};
const within = (v: number, most: number): number => Math.round(Math.max(-most, Math.min(most, Number.isFinite(v) ? v : 0)));
const sized = (v: number): number => Math.max(1, Math.round(Math.min(LARGE, Number.isFinite(v) ? Math.abs(v) : 1)));

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this takes out.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f\u200b\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
/** Words as a shape keeps them. */
export const plainWords = (v: unknown): string => (typeof v === "string" ? v.slice(0, 200_000).replace(/\r\n?/g, "\n").replace(CONTROL, "").replace(/\t/g, " ").replace(/^\n+|\s+$/g, "") : "");

/** The three sizes Canvas draws words in, by how large the file has them. `usual` is the file's own everyday size. */
export const sizeFor = (px: number, small: number, large: number): TextSize | undefined => (px > 0 && px < small ? "small" : px > large ? "large" : undefined);
/** How wide words are, near enough to give them room before they are drawn. */
const about = (px: number) => (text: string): number => text.length * px * 0.56;

/** The position of the nth child: numbered, so a file of thousands makes no long keys. */
const posAt = (n: number): string => `${String(n).padStart(6, "0")}5`;

export interface Look { fill: Fill; stroke: Fill; text?: string; size?: TextSize | undefined; url?: unknown; hidden?: boolean; locked?: boolean; corners?: "soft"; shadow?: boolean; dash?: "dashed" }
export interface LineLook { route: Route; fromHead: Head; toHead: Head; stroke: Fill; line?: "dashed" | "thick" | undefined; text?: string; hidden?: boolean; curve?: boolean; fromMark?: Mark | undefined; toMark?: Mark | undefined; dotted?: boolean }

export class Making {
  readonly doc = new Map<ShapeId, Shape>();
  readonly pictures: WaitingPicture[] = [];
  /** Shapes past what one board holds, and words that were cut. */
  over = 0;
  clipped = 0;
  private n = 0;

  private next(): ShapeId | null {
    if (this.doc.size >= ROOM_MAX) { this.over++; return null; }
    return `c:${++this.n}`;
  }
  private words(v: string | undefined): string {
    const text = plainWords(v);
    if (text.length <= MAX_TEXT) return text;
    this.clipped++;
    // Never half of a character at the cut.
    return text.slice(0, MAX_TEXT).replace(/[\uD800-\uDBFF]$/, "");
  }

  box(kind: BoxKind, at: Rect & { rot?: number }, parent: ParentId, look: Look): ShapeId | null {
    const id = this.next();
    if (!id) return null;
    const text = this.words(look.text), source = look.url === undefined ? null : parseSource({ kind: "page", url: look.url }), size = look.size && text ? look.size : undefined;
    const w = sized(at.w), px = textPx({ textSize: size }), turn = at.rot ?? 0;
    const shape: BoxShape = {
      kind, parent: { id: parent, pos: posAt(this.n) }, x: within(at.x, FAR), y: within(at.y, FAR), w, h: heightFor(kind, text, w, sized(at.h), about(px)),
      rot: Number.isFinite(turn) ? turn % (Math.PI * 2) : 0, fill: look.fill, stroke: look.stroke,
      ...(text ? { text } : {}), ...(size ? { textSize: size } : {}), ...(source ? { source } : {}), ...(look.hidden ? { hidden: true } : {}), ...(look.locked ? { locked: true } : {}),
      ...(kind === "rect" && look.corners ? { corners: look.corners } : {}), ...(kind !== "text" && look.shadow ? { shadow: true } : {}), ...(kind !== "text" && look.stroke !== "none" && look.dash ? { dash: look.dash } : {}),
    };
    this.doc.set(id, shape);
    return id;
  }

  /** A text box as wide as its longest line needs, so words that stood on one line still do. */
  textBox(at: { x: number; y: number; w: number; h: number; rot?: number }, parent: ParentId, look: Look): ShapeId | null {
    const px = textPx({ textSize: look.size }), longest = Math.max(0, ...plainWords(look.text).split("\n").map(about(px)));
    return this.box("text", { ...at, w: Math.max(at.w, Math.min(longest + 4, 600)) }, parent, look);
  }

  line(from: End, to: End, parent: ParentId, look: LineLook): ShapeId | null {
    const end = (e: End): End => ("shape" in e ? e : { x: within(e.x, FAR), y: within(e.y, FAR) });
    if ("shape" in from && "shape" in to && from.shape === to.shape) return null;
    const id = this.next();
    if (!id) return null;
    const text = this.words(look.text);
    const shape: Connector = {
      kind: "connector", parent: { id: parent, pos: posAt(this.n) }, from: end(from), to: end(to), route: look.route, fromHead: look.fromHead, toHead: look.toHead,
      stroke: look.stroke, ...(look.line ? { line: look.line } : {}), ...(look.line === "dashed" && look.dotted ? { dash: "dotted" as const } : {}), ...(look.curve && look.route === "elbow" ? { curve: true } : {}),
      ...(look.fromHead === "arrow" && look.fromMark ? { fromMark: look.fromMark } : {}), ...(look.toHead === "arrow" && look.toMark ? { toMark: look.toMark } : {}), ...(text ? { text } : {}), ...(look.hidden ? { hidden: true } : {}),
    };
    this.doc.set(id, shape);
    return id;
  }

  /** Words put on a line that is there already, after its own. */
  addToLine(id: ShapeId, text: string): void {
    const s = this.doc.get(id);
    if (isConnector(s)) this.doc.set(id, { ...s, text: this.words([s.text, text].filter(Boolean).join("\n")) });
  }

  /** The sentences every reader ends with. */
  lastNotes(): string[] {
    return [
      ...said(this.clipped, "shape had more words than one holds. They are cut.", "shapes had more words than one holds. They are cut."),
      ...(this.over ? [`A board holds ${ROOM_MAX.toLocaleString("en")} shapes. ${amount(this.over, "more is", "more are")} left out.`] : []),
    ];
  }
}
