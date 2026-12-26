// Hand-offs between Canvas, Creative and Builder, and what the Browser, the Reader, Notes and the Agent put on a board
// (docs/design/cross-app-flow.md, "Canvas, Creative and Builder" and "Put on a board from research apps"). One
// press in one app opens another with small, validated view params under one key, `handoff`. Canvas receives "Put on a
// board" (from Creative's session or Builder's app) and sends "Make an app from this" (to Builder) and "Start a session
// about this" (to Creative) for a frame or a selection. Nothing here touches the host: App.tsx reads the board, commits the
// ops and opens the view. Everything that arrives is untrusted text from another app: only the fields named below are read,
// each is cut to a length, and anything malformed refuses the whole hand-off with a plain sentence.
import { boardThing, parseSource, readWorkScreen, type BoardThing, type SourceRef, type WorkBlueprint, type WorkScreen } from "@mini/sdk";
import type { SmallPicture } from "@mini/sdk/picture";
import { between } from "./fractional";
import { SOURCE_LINE } from "./fromLine";
import { DEFAULT_FILL } from "./kinds";
import { edgePos, isBox, type BoxKind, type BoxShape, type Doc, type DocOp, type Fill, type ParentId, type Rect, type ShapeId, type Tree } from "./model";
import { SKETCH_NAME, screenSketch, sketchCount, sketchSize } from "./screenSketch";
import { quoteStickyHeight } from "./seams";
import { LINE, TEXT_SIZE, wrapLines } from "./textLayout";
import { THING_CARD, type Thing } from "./things";

export const HANDOFF_KEY = "handoff";
export const HANDOFF_V = 1;
/** A hand-off older than this is not applied: view params can come back with a restored layout long after the press. */
export const HANDOFF_MAX_AGE_MS = 10 * 60_000;
/** Where this device keeps the ids of the hand-offs already put on a board, so a reload never puts them on twice. */
export const HANDOFF_SEEN_KEY = "mini.canvas.handoffs.v1";
export const HANDOFF_SEEN_MAX = 20;

export type AppKey = "canvas" | "creative" | "builder";
/** The apps people read and write in: their "Put on a board" says where each note came from. */
export type ResearchKey = "browser" | "reader" | "notes" | "agent";
/** Every app that sends to the board or is opened from it. */
export type SenderKey = AppKey | ResearchKey;
export const APP_ID: Record<SenderKey, string> = {
  canvas: "dev.mini.canvas", creative: "dev.mini.creative", builder: "dev.mini.builder",
  browser: "dev.mini.browser", reader: "dev.mini.reader", notes: "dev.mini.notes", agent: "dev.mini.agent",
};
export const APP_NAME: Record<SenderKey, string> = { canvas: "Canvas", creative: "Creative", builder: "Builder", browser: "Browser", reader: "Reader", notes: "Notes", agent: "Agent" };
/** The icon beside "From <app>" in the notice. */
export const SENDER_ICON: Record<SenderKey, string> = { canvas: "lay1", creative: "users", builder: "puzzle", browser: "globe", reader: "book", notes: "note", agent: "agent" };
const isResearch = (v: unknown): v is ResearchKey => v === "browser" || v === "reader" || v === "notes" || v === "agent";

/** The limits of what Canvas takes from a "Put on a board". */
export const BOARD_LIMITS = { title: 120, about: 600, groups: 8, groupTitle: 80, items: 40, item: 600, total: 150 } as const;
/** The limits of what Canvas sends. Builder's prompt box and Creative's cards take no more than this. */
export const SEND_LIMITS = { title: 120, prefill: 2000, lines: 40, line: 300, cards: 30, card: 500 } as const;

const ID = /^[a-z0-9]{8,40}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** One line of words: control characters and runs of space become one space, trimmed. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
export const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
/** Words that may keep their line breaks: control characters but the newline dropped, at most one blank line in a row. */
const lines = (s: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, " ").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
export const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** A new hand-off id: random, letters and digits only. */
export function handoffId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

// ------------------------------------------------------------------ the way back

/** View params that open the source again, as each app takes them; anything else is left out. */
export type Back =
  | { app: "creative"; params: { session: string; title: string; kind: string } }
  | { app: "builder"; params: { project: string } };

const SESSION = /^[a-z0-9][a-z0-9._-]{0,60}$/;
const KINDS = ["meeting", "brainstorm", "build", "review"];
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

export function readBack(from: AppKey, v: unknown): Back | undefined {
  const b = rec(v);
  if (!b) return undefined;
  if (from === "creative" && typeof b.session === "string" && SESSION.test(b.session) && typeof b.title === "string" && typeof b.kind === "string" && KINDS.includes(b.kind)) {
    return { app: "creative", params: { session: b.session, title: cut(line(b.title), BOARD_LIMITS.title) || "Session", kind: b.kind } };
  }
  if (from === "builder" && typeof b.project === "string" && PROJECT.test(b.project)) return { app: "builder", params: { project: b.project } };
  return undefined;
}

// ------------------------------------------------------------------ Put on a board (arriving)

export interface BoardArrival {
  id: string;
  from: SenderKey;
  title: string;
  about?: string;
  /** `sources`, from a research app only, says where each item came from, item for item; null for one that did not say. */
  groups: { title: string; items: string[]; sources?: (SourceRef | null)[] }[];
  /** A sketch of the screen (Trail, Labs; screenSketch.ts): a Builder app's parts in page order, read only with the lab on. */
  screen?: WorkScreen;
  /** The one whole thing this is, from a research app only (sdk boardHandoff.ts): a live card where the board takes one (`useThings` `sent`), in place of the groups. */
  thing?: BoardThing;
  back?: Back;
  /** Creative's selected cards as slides: each note becomes a frame to present, after one with the title. */
  slides?: true;
  /** Optional portable Board Kit id carried from Creative or Builder (read strictly; malformed is ignored). */
  kitId?: string;
}

export type Read<T> = { ok: true; value: T } | { ok: false; reason: string } | null;

const KIT_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/**
 * What a "Put on a board" asks for, read from view params: null when they carry no hand-off (anything else is left to the
 * rest of Canvas), a refusal in words when one is there but cannot be used, else the board to put down. With `screen` (Canvas's
 * Trail lab on), a Builder app's `screen` is read too, gently (`readWorkScreen`: a part it cannot read is left out); a bad or
 * empty one is no screen, never a refusal, and the groups are drawn as before.
 *
 * From the Browser, the Reader, Notes and the Agent an item is a string or `{ text, from? }`, `from` a `SourceRef` as the SDK reads it
 * (`parseSource`): one it does not read is no source, never a refusal. Creative and Builder send strings alone, as before.
 */
export function readBoardArrival(params: unknown, now: number, o: { screen?: boolean } = {}): Read<BoardArrival> {
  const p = rec(params);
  if (!p || !(HANDOFF_KEY in p)) return null;
  const h = rec(p[HANDOFF_KEY]);
  const from = h && (h.from === "creative" || h.from === "builder" || isResearch(h.from)) ? h.from : null;
  const refuse = (why: string): Read<BoardArrival> => ({ ok: false, reason: `${why} Try again from ${from ? APP_NAME[from] : "the other app"}.` });
  if (!h || !from || h.v !== HANDOFF_V || typeof h.id !== "string" || !ID.test(h.id) || !Array.isArray(h.groups)) return refuse("Canvas could not read what was sent.");
  if (typeof h.at !== "number" || !Number.isFinite(h.at) || Math.abs(now - h.at) > HANDOFF_MAX_AGE_MS) return refuse("That was sent a while ago, so Canvas left the board as it is.");
  const title = typeof h.title === "string" ? cut(line(h.title), BOARD_LIMITS.title) : "";
  if (!title) return refuse("Canvas could not read what was sent.");
  if (h.groups.length === 0 || h.groups.length > BOARD_LIMITS.groups) return refuse(`Canvas takes 1 to ${BOARD_LIMITS.groups} groups at a time.`);
  const groups: BoardArrival["groups"] = [];
  let total = 0;
  for (const raw of h.groups) {
    const g = rec(raw);
    if (!g || typeof g.title !== "string" || !Array.isArray(g.items) || g.items.length > BOARD_LIMITS.items) return refuse("Canvas could not read what was sent.");
    const read = g.items.map((i: unknown) => (typeof i === "string" ? { text: i, from: null } : isResearch(from) ? readItem(i) : null));
    if (!read.every((i) => i !== null)) return refuse("Canvas could not read what was sent.");
    const kept = read.map((i) => ({ text: cut(lines(i.text), BOARD_LIMITS.item), from: i.from })).filter((i) => i.text !== "");
    total += kept.length;
    groups.push({
      title: cut(line(g.title), BOARD_LIMITS.groupTitle) || "Group", items: kept.map((i) => i.text),
      ...(kept.some((i) => i.from) ? { sources: kept.map((i) => i.from) } : {}),
    });
  }
  if (total > BOARD_LIMITS.total) return refuse(`Canvas takes at most ${BOARD_LIMITS.total} notes at a time.`);
  const about = typeof h.about === "string" ? cut(lines(h.about), BOARD_LIMITS.about) : "";
  const back = isResearch(from) ? undefined : readBack(from, h.back);
  const screen = o.screen && from === "builder" ? readWorkScreen(h.screen) : null, thing = isResearch(from) ? boardThing(h.thing) : null;
  const kitId = typeof h.kitId === "string" && KIT_ID.test(h.kitId) ? h.kitId : undefined;
  return { ok: true, value: { id: h.id, from, title, groups, ...(about ? { about } : {}), ...(screen ? { screen } : {}), ...(thing ? { thing } : {}), ...(back ? { back } : {}), ...(from === "creative" && h.slides === true && total > 0 ? { slides: true as const } : {}), ...(kitId ? { kitId } : {}) } };
}

/** An item from a research app: its words, and where they came from when that reads. Null when it has no words of its own. */
function readItem(v: unknown): { text: string; from: SourceRef | null } | null {
  const r = rec(v);
  return r && typeof r.text === "string" ? { text: r.text, from: parseSource(r.from) } : null;
}

/** The ids of hand-offs already put on a board, as stored: well-formed ids only, the newest last, at most HANDOFF_SEEN_MAX. */
export function readSeen(stored: unknown): string[] {
  return Array.isArray(stored) ? stored.filter((s): s is string => typeof s === "string" && ID.test(s)).slice(-HANDOFF_SEEN_MAX) : [];
}
export const addSeen = (seen: readonly string[], id: string): string[] => [...seen.filter((s) => s !== id), id].slice(-HANDOFF_SEEN_MAX);

export interface ArrivalTarget {
  doc: Doc;
  tree: Tree;
  /** Everything already on the board, as one box (null for an empty board). The new shapes go to its right. */
  beside: Rect | null;
  /** Where the middle of an arrival on an empty board goes: the middle of the view. */
  anchor: { x: number; y: number };
  nextId: () => ShapeId;
  /** The words under the title: where it came from and the day. */
  source: string;
}

export interface ArrivalResult {
  ops: DocOp[];
  /** The top-level shapes it adds, to select. */
  top: ShapeId[];
  bounds: Rect;
  frames: number;
  notes: number;
  /** A sketch of the screen: how many parts it drew (its one frame is counted in `frames`). */
  parts?: number;
}

export const NOTE_W = 200;
/** The heading: its narrowest width, the widest the line under the title gets, the space under the title, and the space
 * between the heading and the frames (a frame's name sits FRAME_LABEL.size + FRAME_LABEL.gap above it). */
export const HEAD_MIN_W = 480;
export const META_MAX_W = 640;
export const TITLE_GAP = 8;
export const HEAD_GAP = 48;
export const NOTE_MIN = 120;
export const GAP = 24;
export const FRAME_GAP = 40;
/** How far to the right of what is on the board the arrival starts. */
export const ARRIVAL_SPACE = 160;

/** The groups an arrival puts down: a lane with no cards adds nothing, so it is left out rather than drawn as an empty frame. */
const filled = (h: BoardArrival) => h.groups.filter((g) => g.items.length > 0);

/** How many shapes an arrival adds, for the board's limit: the title, the line under it, a frame per filled group and its notes. */
export function arrivalSize(h: BoardArrival): number {
  if (h.screen) return 1 + 1 + sketchSize(h.screen);
  const groups = filled(h);
  if (h.slides) return 2 + 2 + 2 * groups.reduce((n, g) => n + g.items.length, 0);
  return 1 + 1 + groups.length + groups.reduce((n, g) => n + g.items.length, 0);
}

/** How tall a text shape must be to hold `text` at `w` wide (the board's one text size; textFit.ts leaves 8 under the last line). */
export function textHeight(text: string, w: number): number {
  const rows = wrapLines(text, w, (s) => s.length * TEXT_SIZE * 0.55).length;
  return Math.ceil(rows * TEXT_SIZE * LINE) + 8;
}

/**
 * The create ops that put an arrival on the board: the title on a line of its own, then one text shape under it saying
 * where it came from (and, on the next line, what it is, when the sender said), then one frame per group that has items,
 * side by side, named for the group, with a sticky note for each item inside it (two columns past six). The board draws
 * all text at one size (textLayout.ts), so the title reads as a heading by standing alone with room around it; each text
 * box is as tall as its words, so none overlaps the next. It goes to the right of everything on the board, top-aligned
 * with it, so it never covers a shape; on an empty board it is centred on `anchor`. One list of ops, so it is one step of
 * the board's Undo. A hand-off with a `screen` (Trail, Labs) draws one frame, "Screen", that looks like the app in place of the
 * frames per group (screenSketch.ts); the heading above it is the same.
 */
export function arrivalOps(h: BoardArrival, t: ArrivalTarget): ArrivalResult {
  const parts: ArrivalPart[] = [];
  const sketch = h.screen ? screenSketch(h.screen) : null;
  const slides = h.slides ? slideParts(h) : null;
  const groups = sketch || slides ? [] : filled(h);
  // The frames first, to know how wide the heading may be; the heading is laid out above them once that is known.
  let x = 0, notes = 0, tallest = 0;
  if (sketch) {
    parts.push({ kind: "frame", x: 0, y: 0, w: sketch.w, h: sketch.h, text: SKETCH_NAME });
    for (const p of sketch.parts) parts.push({ kind: p.kind, x: p.x, y: p.y, w: p.w, h: p.h, text: p.text, fill: p.fill, stroke: p.stroke, in: 0 });
    x = sketch.w + FRAME_GAP;
    tallest = sketch.h;
  }
  if (slides) { parts.push(...slides.parts); x = slides.w + FRAME_GAP; tallest = slides.h; }
  const frameCount = sketch ? 1 : slides ? slides.count : groups.length;
  for (const g of groups) {
    const cols = g.items.length > 6 ? 2 : 1;
    const heights = g.items.map((i) => quoteStickyHeight(i, NOTE_W, NOTE_MIN, TEXT_SIZE));
    const rows: number[] = [];
    heights.forEach((hh, i) => { const r = Math.floor(i / cols); rows[r] = Math.max(rows[r] ?? 0, hh); });
    const fw = cols * NOTE_W + (cols + 1) * GAP;
    const fh = Math.max(NOTE_MIN + 2 * GAP, rows.reduce((n, r) => n + r + GAP, GAP) + GAP);
    const frame = parts.length;
    parts.push({ kind: "frame", x, y: 0, w: fw, h: fh, text: g.title });
    let ry = GAP + 8;
    rows.forEach((rh, r) => {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c, text = g.items[i];
        if (text === undefined) continue;
        parts.push({ kind: "sticky", x: GAP + c * (NOTE_W + GAP), y: ry, w: NOTE_W, h: heights[i] ?? NOTE_MIN, text, in: frame, source: g.sources?.[i] });
        notes++;
      }
      ry += rh + GAP;
    });
    x += fw + FRAME_GAP;
    tallest = Math.max(tallest, fh);
  }
  const width = Math.max(HEAD_MIN_W, x - FRAME_GAP);
  const metaW = Math.min(width, META_MAX_W);
  const meta = h.about ? `${t.source}\n${h.about}` : t.source;
  const titleH = textHeight(h.title, width), metaH = textHeight(meta, metaW);
  // The heading goes above the frames; their names are drawn just above each frame, so HEAD_GAP keeps clear of those.
  const headH = titleH + TITLE_GAP + metaH + (frameCount ? HEAD_GAP : 0);
  for (const p of parts) if (p.in === undefined) p.y += headH;
  parts.unshift({ kind: "text", x: 0, y: 0, w: width, h: titleH, text: h.title }, { kind: "text", x: 0, y: titleH + TITLE_GAP, w: metaW, h: metaH, text: meta });
  for (const p of parts) if (p.in !== undefined) p.in += 2;
  const height = frameCount ? headH + tallest : titleH + TITLE_GAP + metaH;
  return { ...placeParts(parts, { w: width, h: height }, t), frames: frameCount, notes, ...(sketch ? { parts: sketch.parts.length } : {}) };
}

/** A slide's size on the board, sixteen by nine: small, so its words are large when it is presented. */
const SLIDE = { w: 320, h: 180, pad: 28, row: 4 } as const;
/** One frame for the title and one for each card, in rows, each with its words in one text box; a long card makes its frame taller. */
function slideParts(h: BoardArrival): { parts: ArrivalPart[]; w: number; h: number; count: number } {
  const all = [{ name: h.title, words: [h.title, h.about].filter(Boolean).join("\n\n") }, ...h.groups.flatMap((g) => g.items.map((i) => ({ name: cut(line(withoutVotes(i)), BOARD_LIMITS.groupTitle), words: withoutVotes(i) })))];
  const parts: ArrivalPart[] = [], inner = SLIDE.w - 2 * SLIDE.pad;
  let y = 0, w = 0;
  for (let r = 0; r < all.length; r += SLIDE.row) {
    const row = all.slice(r, r + SLIDE.row), tall = Math.max(SLIDE.h, ...row.map((s) => textHeight(s.words, inner) + 2 * SLIDE.pad));
    row.forEach((s, i) => {
      const frame = parts.length, at = textHeight(s.words, inner);
      parts.push({ kind: "frame", x: i * (SLIDE.w + FRAME_GAP), y, w: SLIDE.w, h: tall, text: s.name });
      parts.push({ kind: "text", x: SLIDE.pad, y: Math.round((tall - at) / 2), w: inner, h: at, text: s.words, in: frame });
    });
    w = Math.max(w, row.length * (SLIDE.w + FRAME_GAP) - FRAME_GAP);
    y += tall + HEAD_GAP;
  }
  return { parts, w, h: y - HEAD_GAP, count: all.length };
}

/** One shape of an arrival as it is laid out: its box from the arrival's own top-left corner, or from the frame `in` it. */
export interface ArrivalPart { kind: BoxKind; x: number; y: number; w: number; h: number; text: string; in?: number; fill?: Fill; stroke?: Fill; source?: SourceRef | null; picture?: SmallPicture; thing?: Thing }

/** A sent thing as its one card, where any arrival goes. */
export const arrivalCard = (thing: Thing, t: ArrivalTarget): ArrivalResult =>
  ({ ...placeParts([{ kind: "rect", x: 0, y: 0, w: THING_CARD.w, h: THING_CARD.h, text: thing.title, fill: "neutral", stroke: "neutral", thing }], THING_CARD, t), frames: 0, notes: 0 });
/** Said of it, and the button that puts its words down in its place, when some came along. */
export const CARD_SUB = "It is a card that stays up to date.", AS_NOTES = "Use sticky notes";
export const hasWords = (h: BoardArrival): boolean => h.groups.some((g) => g.items.some((i) => i !== h.thing?.title));

/**
 * The create ops for laid-out parts, `size` as a whole: to the right of everything on the board and top-aligned with it, or
 * centred on `anchor` on an empty one. A part `in` another (its index) goes inside that frame.
 */
export function placeParts(parts: readonly ArrivalPart[], size: { w: number; h: number }, t: Omit<ArrivalTarget, "source">): Pick<ArrivalResult, "ops" | "top" | "bounds"> {
  const origin = t.beside
    ? { x: Math.round(t.beside.x + t.beside.w + ARRIVAL_SPACE), y: Math.round(t.beside.y) }
    : { x: Math.round(t.anchor.x - size.w / 2), y: Math.round(t.anchor.y - size.h / 2) };
  const ids = parts.map(() => t.nextId());
  const last = new Map<ParentId, string>();
  const pos = (parent: ParentId): string => {
    const prev = last.get(parent);
    const next = prev ? between(prev, null) : parent === "root" ? edgePos(t.doc, t.tree, "root", "front") : between(null, null);
    last.set(parent, next);
    return next;
  };
  const ops: DocOp[] = [];
  const top: ShapeId[] = [];
  // Frames first at the top level, so what they hold exists after them and they sit behind the title.
  const order = parts.map((p, i) => ({ p, i })).sort((a, b) => Number(b.p.kind === "frame") - Number(a.p.kind === "frame"));
  for (const { p, i } of order) {
    const inside = p.in === undefined ? undefined : ids[p.in];
    const parent: ParentId = inside ?? "root";
    const fills = DEFAULT_FILL[p.kind];
    const shape: BoxShape = {
      kind: p.kind, parent: { id: parent, pos: pos(parent) },
      x: inside ? p.x : origin.x + p.x, y: inside ? p.y : origin.y + p.y, w: Math.round(p.w), h: Math.round(p.h), rot: 0,
      fill: p.fill ?? fills.fill, stroke: p.stroke ?? fills.stroke, text: p.text, ...(p.source ? { source: p.source } : {}), ...(p.thing ? { thing: p.thing } : {}), ...(p.picture ? { picture: p.picture } : {}),
    };
    const id = ids[i];
    if (id === undefined) continue;
    ops.push({ op: "create", id, shape });
    if (!inside) top.push(id);
  }
  return { ops, top, bounds: { x: origin.x, y: origin.y, w: size.w, h: size.h } };
}

/** Why a board cannot take an arrival now, in words, or null when it can. */
export interface ArrivalBoardState { status: string; readOnly: boolean; past: boolean; presenting: boolean; fits: boolean }
export function arrivalRefusal(s: ArrivalBoardState, from: SenderKey): string | null {
  return sentRefusal(s, APP_NAME[from]);
}
/** The same, with the sending app by its name. */
export function sentRefusal(s: ArrivalBoardState, name: string): string | null {
  const what = `What ${name} sent`;
  if (s.status === "loading" || s.status === "closed" || s.status === "none") return `${what} could not go on the board: the board is not open. Open Canvas, then try again.`;
  if (s.readOnly) return `This board is view only, so ${what.charAt(0).toLowerCase()}${what.slice(1)} was not added. Ask for edit access, or put it on a board of your own.`;
  if (s.past) return `Canvas is showing an earlier version of this board. Close Board history, then try again from ${name}.`;
  if (s.presenting) return `Canvas is presenting this board. Stop presenting, then try again from ${name}.`;
  if (!s.fits) return `This board does not have room for ${what.charAt(0).toLowerCase()}${what.slice(1)}. Delete some shapes, or start another board.`;
  return null;
}

/** "3 frames and 12 sticky notes", in plain words: only what there is. */
export function arrivalCount(frames: number, notes: number): string {
  const f = frames === 0 ? "" : frames === 1 ? "1 frame" : `${frames} frames`;
  const n = notes === 0 ? "" : notes === 1 ? "1 sticky note" : `${notes} sticky notes`;
  return f && n ? `${f} and ${n}` : f || n;
}

/**
 * The notice's second line: what was actually added. A hand-off with no items adds its title and nothing else. A sketch of the
 * screen (`parts`): "1 frame with 7 parts is on the board."
 */
export function arrivalSentence(frames: number, notes: number, parts?: number, slides = false): string {
  if (slides) return `${frames} slides are on the board, ready to present.`;
  if (parts) return `${sketchCount(parts)} is on the board.`;
  const what = arrivalCount(frames, notes);
  if (!what) return "Its title is on the board. Nothing else was sent.";
  return `${what} ${frames + notes === 1 ? "is" : "are"} on the board.`;
}

/** How far below the end of a "From Creative" line a separate "what it was" box may start (boards put down before it
 * shared that line's box), in board units. */
const ABOUT_REACH = 8;
/** The vote count Creative puts on the last line of a note ("1 vote", "12 votes"): a tally, not part of the idea. */
const VOTES_LINE = /\n\s*\d+ votes?\s*$/;
/** How many votes that line says; 0 when there is none, or nothing besides it. */
export const votesOf = (text: string): number => { const m = VOTES_LINE.exec(text); return m && text.slice(0, m.index).trim() ? Number(/\d+/.exec(m[0])?.[0] ?? 0) : 0; };
/** A note's words without the vote count on its last line, when there are words besides it. */
export const withoutVotes = (text: string): string => {
  const rest = text.replace(VOTES_LINE, "");
  return rest.trim() ? rest : text;
};

/** The line under the title on the board: "From Creative · 16 December 2026". */

export function sourceLine(from: SenderKey, at: number, locale?: string): string {
  return sentLine(APP_NAME[from], at, locale);
}
/** The same line, with the sending app by its name. */
export function sentLine(name: string, at: number, locale?: string): string {
  let day: string;
  try { day = new Date(at).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }); } catch { day = new Date(at).toDateString(); }
  return `From ${name} · ${day}`;
}

// ------------------------------------------------------------------ Make an app / Start a session (leaving)

export interface Outline {
  /** The frame's name, or a plain name for a selection. */
  title: string;
  /** The words on the selected shapes (and what the frames hold), in reading order, one line each. */
  items: string[];
}

/** Shapes whose tops are closer than this read as one row (half a sticky), left to right; else top to bottom. */
export const ROW_TOLERANCE = 40;
export const readingOrder = (a: { x: number; y: number }, b: { x: number; y: number }): number => (Math.abs(a.y - b.y) < ROW_TOLERANCE ? a.x - b.x : a.y - b.y);

export interface OutlineSource {
  doc: Doc;
  tree: Tree;
  bounds(id: ShapeId): Rect | undefined;
}

/**
 * The words of a selection, in the order a person reads them (top to bottom, then left to right): a frame gives everything it
 * holds; any other shape its own words. Frames' own labels are not items. Empty words are left out. The name: one frame
 * selected (alone) is named for its label, or `frameName` ("Frame 2") without one; otherwise a text shape that comes first is
 * the heading (and not an item), else "Ideas from the board".
 */
export function selectionOutline(src: OutlineSource, selection: readonly ShapeId[], frameName: (id: ShapeId) => string): Outline | null {
  const frames: ShapeId[] = [];
  const picked = new Set<ShapeId>();
  const walk = (id: ShapeId) => {
    const s = src.doc.get(id);
    if (!isBox(s)) return;
    if (s.kind === "frame") {
      if (!frames.includes(id)) frames.push(id);
      for (const c of src.tree.children.get(id) ?? []) walk(c);
      return;
    }
    picked.add(id);
  };
  for (const id of selection) walk(id);
  const all = [...picked].flatMap((id) => {
    const s = src.doc.get(id), b = src.bounds(id);
    const text = isBox(s) && typeof s.text === "string" ? line(s.kind === "sticky" ? withoutVotes(s.text) : s.text) : "";
    return text && b && isBox(s) ? [{ text, x: b.x, y: b.y, h: b.h, kind: s.kind }] : [];
  });
  // A board that arrived from another app carries a "From Creative · <day>" line (with what it was, "Brainstorm · 3 cards",
  // on the line under it, or, on a board that arrived before that, in a text box just below): it says where the shapes
  // came from, not what to make.
  const origins = all.filter((p) => p.kind === "text" && SOURCE_LINE.test(p.text));
  const placed = all.filter((p) => p.kind !== "text" || !origins.some((o) => o === p || (p.x === o.x && p.y >= o.y + o.h && p.y <= o.y + o.h + ABOUT_REACH)));
  // Rows within half a sticky of each other read as one row.
  placed.sort(readingOrder);
  if (!placed.length && !frames.length) return null;
  const only = selection.length === 1 && frames.length >= 1 ? frames[0] : undefined;
  const head = placed[0];
  let title = "Ideas from the board";
  if (only) title = line((src.doc.get(only) as BoxShape | undefined)?.text ?? "") || frameName(only);
  else if (head?.kind === "text") { placed.shift(); title = head.text; }
  return { title: cut(title, SEND_LIMITS.title), items: placed.map((p) => cut(p.text, SEND_LIMITS.line)) };
}

/** The sentence and outline Builder's prompt box is filled with. It says what to make; the person reads it and presses Make it. */
export function builderPrefill(o: Outline): string {
  const head = `Make an app for "${o.title}".`;
  const shown = o.items.slice(0, SEND_LIMITS.lines);
  let text = shown.length ? `${head} It should cover:\n${shown.map((i) => `- ${i}`).join("\n")}` : head;
  if (text.length > SEND_LIMITS.prefill) text = `${text.slice(0, SEND_LIMITS.prefill - 1).trimEnd()}…`;
  return text;
}

/** The view params that open the selection again: a Canvas link to these shapes (links.ts takes `go`). */
export type CanvasBack = { go: string; board?: string };

export interface SentToBuilder { handoff: { v: 1; id: string; at: number; from: "canvas"; title: string; prefill: string; screen?: WorkScreen; review?: { sketchKey: string }; blueprint?: WorkBlueprint; back?: CanvasBack } }
export interface SentToCreative { handoff: { v: 1; id: string; at: number; from: "canvas"; title: string; kind: "brainstorm" | "review"; cards: string[]; screen?: WorkScreen; sketchKey?: string; back?: CanvasBack } }

/**
 * Make an app from a sketch (Trail, Labs; sketchToApp.ts): the same head, then the sketched parts in the order they sit on the
 * board, one line each ("- Button “Add”"), in place of "It should cover". Whole lines only; what does not fit is counted.
 */
export function sketchPrefill(title: string, screen: WorkScreen): string {
  const head = `Make an app for "${title}". In this order, top to bottom:`;
  const rows = screen.map((p) => `- ${SKETCH_KIND_WORD[p.k]} “${p.t}”`);
  let text = head;
  for (let i = 0; i < rows.length; i++) {
    const more = rows.length - i - 1;
    const next = `${text}\n${rows[i]}`;
    const tail = more ? `\n- and ${more} more ${more === 1 ? "part" : "parts"}` : "";
    if (`${next}${tail}`.length > SEND_LIMITS.prefill) { const left = rows.length - i; text += `\n- and ${left} more ${left === 1 ? "part" : "parts"}`; break; }
    text = next;
  }
  return text.length > SEND_LIMITS.prefill ? `${text.slice(0, SEND_LIMITS.prefill - 1).trimEnd()}…` : text;
}
/** A sketched part's kind, as the prompt names it. */
export const SKETCH_KIND_WORD: Record<WorkScreen[number]["k"], string> = { heading: "Heading", button: "Button", field: "Field" };

/**
 * Make an app from this. With `screen` (Canvas's Trail lab on and the selection one frame drawn as a sketch of a screen,
 * sketchToApp.ts), the parts go along in page order and the prompt lists them in that order; Builder may show the sketch.
 * With `blueprint` (flowBlueprint.ts), a connected flowchart also carries its structured stages and controls for Builder.
 */
export function toBuilder(o: Outline, id: string, at: number, back: CanvasBack | null, screen?: WorkScreen | null, sketchKey?: string | null, blueprint?: WorkBlueprint | null): SentToBuilder {
  const sketch = screen?.length ? screen : null;
  return {
    handoff: {
      v: 1, id, at, from: "canvas", title: o.title, prefill: sketch ? sketchPrefill(o.title, sketch) : builderPrefill(o),
      // The review follows the sketch into the app (sketchReview.ts): a sketch reviewed in Creative names that review's key.
      ...(sketch ? { screen: sketch } : {}), ...(sketch && sketchKey ? { review: { sketchKey } } : {}), ...(blueprint ? { blueprint } : {}), ...(back ? { back } : {}),
    },
  };
}

/**
 * Start a session about this. With `screen` (Canvas's Trail lab on and the selection one frame drawn as a screen, sketchToApp.ts;
 * docs/design/trail.md "Review a sketch before it's built"), the person is reviewing a design: the session is a review, the
 * sketch goes along for Creative to show, and no starting cards do, since the sketch already shows every part.
 */
export function toCreative(o: Outline, id: string, at: number, back: CanvasBack | null, screen?: WorkScreen | null, sketchKey?: string | null): SentToCreative {
  if (screen?.length) return { handoff: { v: 1, id, at, from: "canvas", title: o.title, kind: "review", cards: [], screen, ...(sketchKey ? { sketchKey } : {}), ...(back ? { back } : {}) } };
  const cards = o.items.slice(0, SEND_LIMITS.cards).map((i) => cut(i, SEND_LIMITS.card));
  return { handoff: { v: 1, id, at, from: "canvas", title: o.title, kind: "brainstorm", cards, ...(back ? { back } : {}) } };
}

// ------------------------------------------------------------------ opening the other app

/** The little `send` needs of `mini`, so a test can stand in for the shell. */
export interface SendHost {
  request(method: string, path: string): Promise<unknown>;
  openView(o: { app: string; view: string; slot?: string; params: unknown }): void;
}
export type Sent = { ok: true } | { ok: false; message: string };
export const APPS_PATH = "/api/v1/apps?context=current";

export const notInstalled = (name: string) => `${name} is not installed here. Install it from the Library, then try again.`;
export const turnedOff = (name: string) => `${name} is turned off. Turn it on in the Library, then try again.`;
/** An app to open: its id, and the name a person knows it by. */
export interface OpenedApp { id: string; name: string }

/**
 * Open `to` with these params. The shell does not say whether an open worked (a refused one shows the shell's own notice), so
 * the installed apps are asked first and a missing or switched-off app is said in plain words. When the list cannot be read
 * the view is opened anyway.
 */
export const sendTo = (to: SenderKey, params: unknown, host: SendHost, where?: { view: string; slot?: string }): Promise<Sent> => openApp({ id: APP_ID[to], name: APP_NAME[to] }, params, host, where);

/** Why an app cannot take anything now (it is missing or switched off), in words; null when it can, or the list cannot be read. */
export async function appProblem(to: OpenedApp, host: Pick<SendHost, "request">): Promise<string | null> {
  const apps = await host.request("GET", APPS_PATH).catch(() => null);
  if (!Array.isArray(apps)) return null;
  const app = apps.find((a) => rec(a)?.id === to.id) as { enabled?: unknown } | undefined;
  return !app ? notInstalled(to.name) : app.enabled === false ? turnedOff(to.name) : null;
}

/** `sendTo` for any app, by its id and name (Add to a task… opens Board, addWork.ts). */
export async function openApp(to: OpenedApp, params: unknown, host: SendHost, where: { view: string; slot?: string } = { view: "main" }): Promise<Sent> {
  try {
    const message = await appProblem(to, host);
    if (message) return { ok: false, message };
    host.openView({ app: to.id, ...where, params });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `${to.name} could not be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
}
