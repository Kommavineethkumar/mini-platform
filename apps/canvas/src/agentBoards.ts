// Opt-in headless board actions for Mini's Agent: listing personal boards, reading one as structured text
// (frames, notes, and flowchart links), and adding a neat frame of sticky notes with conflict-safe undo.
//
// Strictly gated and privacy-preserving:
// - Off by default (`AGENT_KEY` = "agentBoards" in Canvas settings).
// - Only Mini's own Agent (`dev.mini.agent`) when opted in, or the person / Canvas itself.
// - Strictly personal boards on this device (`!ctx.context.account`); team boards are refused with `conflict`.
// - Never exposes hidden shapes, live card (`thing`) payloads, web pages, or opaque shapes.
// - Agent-created shapes use a dedicated `ag...` ShapeId prefix so undo can never touch a person's own shapes.
import { isStill, leftAs } from "@mini/sdk/undo";
import type { WorkerCtx } from "@mini/sdk/worker";
import { COLLAB_LIMITS } from "@mini/types";
import { ROOM_MAX } from "./collab";
import { between } from "./fractional";
import { SOURCE_LINE } from "./fromLine";
import { ARRIVAL_SPACE, cut, GAP, line, NOTE_MIN, NOTE_W, readingOrder, withoutVotes } from "./handoff";
import { DEFAULT_FILL } from "./kinds";
import { offBoard } from "./layerFlags";
import {
  buildTree,
  edgePos,
  FILLS,
  isAgentShape,
  isBox,
  isConnector,
  validShape,
  type BoxShape,
  type Doc,
  type Fill,
  type ParentId,
  type Rect,
  type Shape,
  type ShapeId,
} from "./model";
import { quoteStickyHeight } from "./seams";
import { TEXT_SIZE } from "./textLayout";
import { docOf } from "./timelineDates";
import { ownBoards, ownBoardsKey, summarizeBoard } from "./widgets";

export const AGENT_APP = "dev.mini.agent";
/** Opt-in setting key and plain title (kept in sync with apps/canvas/manifest.json). */
export const AGENT_KEY = "agentBoards";
export const AGENT_TITLE = "Let Mini's Agent read and add notes to my own boards";
export const TURN_ON = `Canvas keeps your boards private until you allow this. Turn on “${AGENT_TITLE}” in Canvas's settings, then try again.`;
export const NOT_YOU = "Only the person, and Mini's own Agent once they allow it, can reach their boards.";
export const SHARED =
  "Boards in a team workspace are shared with other people, and the Agent only reaches personal boards on this device. Open Canvas to view or edit them.";

const MAIN_ID = "main";
const MAIN_TITLE = "Personal canvas";
const MOST = { boards: 30, frames: 20, notes: 100, links: 50, addNotes: 20, noteLen: 500, frameLen: 80 } as const;
const NOTE_FILLS: ReadonlySet<string> = new Set(FILLS.filter((f) => f !== "none"));

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const invalid = (message: string) => fail("invalid_input", message);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const given = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
const fold = (s: string): string => s.toLowerCase().normalize("NFKC").replace(/\s+/g, " ").trim();
const upTo = (v: unknown, usual: number, most: number): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.min(Math.floor(v), most) : usual;

/** Who may call headless board actions: the person, Canvas itself, or Mini's Agent once opted in, in a personal workspace. */
export function letInBoard({ actor, context, settings }: Pick<WorkerCtx, "actor" | "context" | "settings">, task?: string): void {
  const agent = (actor.kind === "agent" || actor.kind === "app") && actor.appId === AGENT_APP;
  const person = !task && (actor.kind === "user" || (actor.kind === "app" && actor.appId === "dev.mini.canvas"));
  if (!agent && !person) throw fail("forbidden", NOT_YOU);
  if (agent && settings?.[AGENT_KEY] !== true) throw fail("forbidden", TURN_ON);
  if (context.account) throw fail("conflict", SHARED);
}

/** Who may list personal board titles and previews for Creative Bring in: only the person, Canvas, or Creative itself (never an agent or run). */
export function letInBoardCards({ actor, context }: Pick<WorkerCtx, "actor" | "context">, task?: string): void {
  const allowed = !task && (actor.kind === "user" || (actor.kind === "app" && (actor.appId === "dev.mini.canvas" || actor.appId === "dev.mini.creative")));
  if (!allowed) throw fail("forbidden", "Only the person, Canvas, or Creative can read personal board summaries here.");
  if (context.account) throw fail("conflict", SHARED);
}

interface BoardRef {
  id: string;
  title: string;
  prefix: string;
  at: number;
}

async function kvGet(ctx: WorkerCtx, key: string): Promise<unknown> {
  return (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
}

async function readRoomEntries(
  ctx: WorkerCtx,
  prefix: string,
): Promise<{ ids: string[]; values: unknown[]; capped: boolean }> {
  const entryPrefix = `${prefix}/e/`;
  const limit = COLLAB_LIMITS.roomEntries;
  try {
    const rows = (await ctx.cap<{ entries?: { key: string; value?: unknown }[] }>("storage.kv", "getPrefix", { prefix: entryPrefix, limit }))?.entries;
    if (Array.isArray(rows)) {
      return {
        ids: rows.map((r) => r.key.slice(entryPrefix.length)),
        values: rows.map((r) => r.value ?? null),
        capped: rows.length >= limit,
      };
    }
  } catch {
    /* fall back to list + get */
  }
  const keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: entryPrefix }))?.keys ?? []).filter((k) =>
    k.startsWith(entryPrefix),
  );
  const first = keys.slice(0, limit);
  const values = await Promise.all(first.map((k) => kvGet(ctx, k)));
  return { ids: first.map((k) => k.slice(entryPrefix.length)), values, capped: keys.length > limit };
}

async function personalBoards(ctx: WorkerCtx): Promise<BoardRef[]> {
  const raw = await kvGet(ctx, ownBoardsKey(ctx.context.workspace)).catch(() => null);
  const extra = ownBoards(raw, MOST.boards).map((b) => ({
    id: b.id,
    title: b.title,
    prefix: `collab/v1/p/${b.id}`,
    at: b.at,
  }));
  return [{ id: MAIN_ID, title: MAIN_TITLE, prefix: "collab/v1/p/canvas", at: 0 }, ...extra];
}

async function resolveBoard(ctx: WorkerCtx, asked: unknown): Promise<BoardRef> {
  const all = await personalBoards(ctx);
  const name = typeof asked === "string" ? asked.trim() : "";
  if (!name) return all[0] ?? { id: MAIN_ID, title: MAIN_TITLE, prefix: "collab/v1/p/canvas", at: 0 };
  const folded = fold(name);
  if (folded === MAIN_ID || folded === "main board" || folded === fold(MAIN_TITLE)) {
    return all[0] ?? { id: MAIN_ID, title: MAIN_TITLE, prefix: "collab/v1/p/canvas", at: 0 };
  }
  const byId = all.filter((b) => b.id === name);
  const found = byId.length ? byId : all.filter((b) => fold(b.title) === folded);
  const [one] = found;
  if (!one) throw fail("not_found", `There is no personal board “${name}” here. canvas.boards.list.v1 lists them.`);
  if (found.length > 1) {
    throw invalid(`${found.length} boards are called “${one.title}”. Use the id of one: ${found.slice(0, 5).map((b) => b.id).join(", ")}.`);
  }
  return one;
}

function visibleText(shape: Shape | undefined): string {
  if (!isBox(shape) || typeof shape.text !== "string") return "";
  const raw = shape.kind === "sticky" ? withoutVotes(shape.text) : shape.text;
  const cleaned = line(raw);
  if (!cleaned) return "";
  if (shape.kind === "text" && SOURCE_LINE.test(cleaned)) return "";
  return cleaned;
}

function boardBoxBounds(doc: Doc): Rect | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of doc.values()) {
    if (!isBox(s) || s.hidden || s.parent.id !== "root") continue;
    minX = Math.min(minX, s.x);
    minY = Math.min(minY, s.y);
    maxX = Math.max(maxX, s.x + s.w);
    maxY = Math.max(maxY, s.y + s.h);
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function visibleSnippets(doc: Doc): { frames: string[]; texts: string[] } {
  const tree = buildTree(doc);
  const off = offBoard(doc, tree);
  const frames: string[] = [];
  const texts: string[] = [];
  const boxes: { shape: BoxShape; text: string }[] = [];
  for (const [id, s] of doc) {
    if (off.has(id) || !isBox(s)) continue;
    const text = visibleText(s);
    if (!text) continue;
    boxes.push({ shape: s, text });
  }
  boxes.sort((a, b) => readingOrder(a.shape, b.shape));
  for (const { shape, text } of boxes) {
    if (shape.kind === "frame") frames.push(text);
    else texts.push(text);
  }
  return { frames, texts };
}

export interface ListedBoard {
  id: string;
  title: string;
  shapes: number;
  frames: number;
  updatedAt?: number;
  preview?: string;
}

/** `canvas.boards.list.v1`: list personal boards on this device with optional word search over titles and visible notes. */
export async function listAgentBoards(ctx: WorkerCtx, input: unknown) {
  const { query, limit } = given(input);
  const words = fold(typeof query === "string" ? query : "").split(" ").filter(Boolean);
  const most = upTo(limit, 15, MOST.boards);
  const refs = await personalBoards(ctx);
  const rows: ListedBoard[] = [];

  for (const ref of refs) {
    const read = await readRoomEntries(ctx, ref.prefix);
    const summary = summarizeBoard("personal", read.values, read.ids.length, read.ids);
    const doc = docOf(read.ids, read.values);
    const off = offBoard(doc, buildTree(doc));
    // Skip an empty main board so a clean workspace reports no boards until something is placed on it.
    if (ref.id === MAIN_ID && [...doc.keys()].every((id) => off.has(id))) continue;
    const { frames, texts } = visibleSnippets(doc);
    const allWords = [ref.title, ...frames, ...texts];
    if (words.length > 0) {
      const hay = fold(allWords.join(" "));
      if (!words.every((w) => hay.includes(w))) continue;
    }
    const matching = words.length > 0 ? [...frames, ...texts].filter((t) => words.some((w) => fold(t).includes(w))) : [...frames, ...texts];
    const preview = cut((matching.length ? matching : [...frames, ...texts]).slice(0, 4).join(" · "), 160);
    const updatedAt = Math.max(summary.editedAt ?? 0, ref.at) || undefined;
    rows.push({
      id: ref.id,
      title: ref.title,
      shapes: summary.shapes,
      frames: summary.frames,
      ...(updatedAt ? { updatedAt } : {}),
      ...(preview ? { preview } : {}),
    });
  }

  rows.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.title.localeCompare(b.title));
  return {
    boards: rows.slice(0, most),
    ...(rows.length > most ? { more: rows.length - most } : {}),
    private: true as const,
  };
}

/** `canvas.board.summary.v1`: read one personal board as structured frames, sticky notes, and flowchart links. */
export async function summarizeAgentBoard(ctx: WorkerCtx, input: unknown) {
  const ref = await resolveBoard(ctx, given(input).board);
  const read = await readRoomEntries(ctx, ref.prefix);
  const summary = summarizeBoard("personal", read.values, read.ids.length, read.ids);
  const doc = docOf(read.ids, read.values);
  const tree = buildTree(doc);
  const off = offBoard(doc, tree);

  const visibleBoxes = new Map<ShapeId, BoxShape>();
  const labels = new Map<ShapeId, string>();
  for (const [id, shape] of doc) {
    if (off.has(id) || !isBox(shape)) continue;
    visibleBoxes.set(id, shape);
    const text = visibleText(shape);
    if (text) labels.set(id, cut(text, 240));
  }

  let budget: number = MOST.notes;
  let incomplete = read.capped;

  const frameIds = [...visibleBoxes.entries()]
    .filter(([, s]) => s.kind === "frame")
    .sort(([, a], [, b]) => readingOrder(a, b))
    .map(([id]) => id);
  if (frameIds.length > MOST.frames) incomplete = true;

  const inAnyFrame = new Set<ShapeId>();
  const frames: { id: string; title: string; notes: { id: string; kind: string; text: string }[] }[] = [];
  for (const fId of frameIds.slice(0, MOST.frames)) {
    const fShape = visibleBoxes.get(fId);
    if (!fShape) continue;
    const childBoxes: { id: ShapeId; shape: BoxShape; text: string }[] = [];
    for (const cId of tree.children.get(fId) ?? []) {
      const cShape = visibleBoxes.get(cId);
      if (!cShape || cShape.kind === "frame") continue;
      inAnyFrame.add(cId);
      const text = labels.get(cId);
      if (text) childBoxes.push({ id: cId, shape: cShape, text });
    }
    childBoxes.sort((a, b) => readingOrder(a.shape, b.shape));
    const kept = childBoxes.slice(0, Math.max(0, budget));
    if (childBoxes.length > kept.length) incomplete = true;
    budget -= kept.length;
    frames.push({
      id: fId,
      title: labels.get(fId) || "Frame",
      notes: kept.map((c) => ({ id: c.id, kind: c.shape.kind, text: c.text })),
    });
  }

  const looseBoxes: { id: ShapeId; shape: BoxShape; text: string }[] = [];
  for (const [id, shape] of visibleBoxes) {
    if (shape.kind === "frame" || inAnyFrame.has(id)) continue;
    const text = labels.get(id);
    if (text) looseBoxes.push({ id, shape, text });
  }
  looseBoxes.sort((a, b) => readingOrder(a.shape, b.shape));
  const keptLoose = looseBoxes.slice(0, Math.max(0, budget));
  if (looseBoxes.length > keptLoose.length) incomplete = true;

  const links: { from: string; to: string; label?: string }[] = [];
  for (const [id, shape] of doc) {
    if (off.has(id) || !isConnector(shape)) continue;
    const fromId = "shape" in shape.from ? shape.from.shape : null;
    const toId = "shape" in shape.to ? shape.to.shape : null;
    if (!fromId || !toId) continue;
    const fromText = labels.get(fromId);
    const toText = labels.get(toId);
    if (!fromText || !toText) continue;
    if (links.length >= MOST.links) {
      incomplete = true;
      break;
    }
    const label = typeof shape.text === "string" ? cut(line(shape.text), 80) : "";
    links.push({ from: fromText, to: toText, ...(label ? { label } : {}) });
  }

  const updatedAt = Math.max(summary.editedAt ?? 0, ref.at) || undefined;
  return {
    board: {
      id: ref.id,
      title: ref.title,
      shapes: summary.shapes,
      frames: summary.frames,
      ...(updatedAt ? { updatedAt } : {}),
    },
    frames,
    notes: keptLoose.map((n) => ({ id: n.id, kind: n.shape.kind, text: n.text })),
    links,
    ...(incomplete ? { incomplete: true as const } : {}),
    open: {
      app: "dev.mini.canvas",
      view: "main",
      ...(ref.id !== MAIN_ID ? { params: { board: ref.id } } : {}),
    },
    private: true as const,
  };
}

interface NewNote {
  text: string;
  color: Fill;
}

function parseNotes(raw: unknown): NewNote[] {
  if (!Array.isArray(raw) || raw.length === 0) throw invalid("Give at least one note to add to the board.");
  if (raw.length > MOST.addNotes) throw invalid(`Add at most ${MOST.addNotes} notes at a time.`);
  return raw.map((item, i) => {
    const textRaw = typeof item === "string" ? item : isRecord(item) && typeof item.text === "string" ? item.text : "";
    const text = textRaw.replace(/\r\n?/g, "\n").trim();
    if (!text) throw invalid(`Note ${i + 1} has no text.`);
    if (text.length > MOST.noteLen) throw invalid(`Keep each note under ${MOST.noteLen} characters. Note ${i + 1} is longer.`);
    const colorRaw = isRecord(item) && typeof item.color === "string" ? item.color : undefined;
    if (colorRaw !== undefined && !NOTE_FILLS.has(colorRaw)) {
      throw invalid(`Choose a note colour from: ${[...NOTE_FILLS].join(", ")}.`);
    }
    const color: Fill = (colorRaw as Fill | undefined) ?? DEFAULT_FILL.sticky.fill;
    return { text, color };
  });
}

/** How often a change is made again on the board as it is now, when something else was written there meanwhile. */
const TRIES = 8;

/** Where the board is up to. Read before the board itself: a change is written only while this is what it was. */
const metaOf = (ctx: WorkerCtx, prefix: string): Promise<unknown> => kvGet(ctx, `${prefix}/meta`);

/** Writes the shapes, unless the board has changed since `oldMeta` was read: false then, and nothing is written. `anyway` writes them all the same. */
async function writeRoomShapes(
  ctx: WorkerCtx,
  prefix: string,
  writes: { id: ShapeId; shape: Shape | null }[],
  now: number,
  oldMeta: unknown,
  anyway = false,
): Promise<boolean> {
  const meta = isRecord(oldMeta) ? oldMeta : { v: 1 };
  let head = typeof meta.head === "number" && Number.isFinite(meta.head) ? meta.head : 0;
  const entries: Record<string, unknown> = {};
  for (const w of writes) {
    const prev = await kvGet(ctx, `${prefix}/e/${w.id}`);
    if (isRecord(prev) && typeof prev.seq === "number" && prev.seq > head) head = prev.seq;
    head += 1;
    const mark = { seq: head, by: "me", at: now };
    entries[`${prefix}/e/${w.id}`] = w.shape ? { value: w.shape, ...mark } : { tomb: true, ...mark };
  }
  entries[`${prefix}/meta`] = { ...meta, head };
  if (anyway) { await ctx.cap("storage.kv", "setMany", { entries }); return true; }
  const checks = { [`${prefix}/meta`]: oldMeta === null ? { present: false } : { present: true, value: oldMeta } };
  return (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { checks, entries, deleteKeys: [] }))?.swapped === true;
}

/** `canvas.notes.add.v1`: add sticky notes (optionally grouped in a frame) to a personal board with conflict-safe undo. */
export async function addBoardNotes(ctx: WorkerCtx, input: unknown, now: number, random: () => number) {
  const { board, frame, notes: rawNotes } = given(input);
  const notes = parseNotes(rawNotes);
  const frameTitle = typeof frame === "string" ? cut(line(frame), MOST.frameLen) : "";
  const ref = await resolveBoard(ctx, board);
  // Two runs that add notes at the same moment would both find the same free place, and one's would lie under the other's.
  for (let n = 1; ; n++) {
    const meta = await metaOf(ctx, ref.prefix), read = await readRoomEntries(ctx, ref.prefix), made = notesBeside(docOf(read.ids, read.values), notes, frameTitle, now, random);
    if (await writeRoomShapes(ctx, ref.prefix, made.writes, now, meta, n === TRIES)) return addedNotesReply(ref, frameTitle, made);
  }
}

interface MadeNotes {
  writes: { id: ShapeId; shape: BoxShape }[];
  frameId: ShapeId | null;
  addedNotes: { id: ShapeId; text: string }[];
}

/** The notes, and the frame round them, to the right of what is on the board. */
function notesBeside(doc: Doc, notes: readonly NewNote[], frameTitle: string, now: number, random: () => number): MadeNotes {
  if (doc.size + notes.length + (frameTitle ? 1 : 0) > ROOM_MAX) {
    throw fail("conflict", `This board is full: it holds at most ${ROOM_MAX} shapes. Use another board, or take something off this one first.`);
  }
  const tree = buildTree(doc);

  const existing = boardBoxBounds(doc);
  const origin = existing
    ? { x: Math.round(existing.x + existing.w + ARRIVAL_SPACE), y: Math.round(existing.y) }
    : { x: 0, y: 0 };

  const cols = notes.length > 6 ? 2 : 1;
  const heights = notes.map((n) => quoteStickyHeight(n.text, NOTE_W, NOTE_MIN, TEXT_SIZE));
  const rowHeights: number[] = [];
  heights.forEach((h, i) => {
    const r = Math.floor(i / cols);
    rowHeights[r] = Math.max(rowHeights[r] ?? 0, h);
  });

  const tag = `ag${now.toString(36).slice(-6)}${Math.floor(random() * 36 ** 4).toString(36).padStart(4, "0")}`;
  let seqId = 1;
  const nextId = (): ShapeId => `${tag}:${seqId++}`;

  const lastPos = new Map<ParentId, string>();
  const posFor = (parent: ParentId): string => {
    const prev = lastPos.get(parent);
    const next = prev ? between(prev, null) : parent === "root" ? edgePos(doc, tree, "root", "front") : between(null, null);
    lastPos.set(parent, next);
    return next;
  };

  const writes: { id: ShapeId; shape: BoxShape }[] = [];
  let frameId: ShapeId | null = null;
  if (frameTitle) {
    frameId = nextId();
    const fw = cols * NOTE_W + (cols + 1) * GAP;
    const fh = Math.max(NOTE_MIN + 2 * GAP, rowHeights.reduce((n, rh) => n + rh + GAP, GAP) + GAP);
    const fShape: BoxShape = {
      kind: "frame",
      parent: { id: "root", pos: posFor("root") },
      x: origin.x,
      y: origin.y,
      w: Math.round(fw),
      h: Math.round(fh),
      rot: 0,
      fill: DEFAULT_FILL.frame.fill,
      stroke: DEFAULT_FILL.frame.stroke,
      text: frameTitle,
    };
    const err = validShape(frameId, fShape);
    if (err) throw invalid(`Could not build frame: ${err}`);
    writes.push({ id: frameId, shape: fShape });
  }

  const addedNotes: { id: ShapeId; text: string }[] = [];
  let ry = frameId ? GAP + 8 : 0;
  rowHeights.forEach((rh, r) => {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const note = notes[idx];
      if (!note) continue;
      const id = nextId();
      const parent: ParentId = frameId ?? "root";
      const x = frameId ? GAP + c * (NOTE_W + GAP) : origin.x + c * (NOTE_W + GAP);
      const y = frameId ? ry : origin.y + ry;
      const shape: BoxShape = {
        kind: "sticky",
        parent: { id: parent, pos: posFor(parent) },
        x: Math.round(x),
        y: Math.round(y),
        w: NOTE_W,
        h: Math.round(heights[idx] ?? NOTE_MIN),
        rot: 0,
        fill: note.color,
        stroke: DEFAULT_FILL.sticky.stroke,
        text: note.text,
      };
      const err = validShape(id, shape);
      if (err) throw invalid(`Could not build sticky note: ${err}`);
      writes.push({ id, shape });
      addedNotes.push({ id, text: note.text });
    }
    ry += rh + GAP;
  });

  return { writes, frameId, addedNotes };
}

function addedNotesReply(ref: BoardRef, frameTitle: string, { writes, frameId, addedNotes }: MadeNotes) {
  const shapeDigests = leftAs(Object.fromEntries(writes.map((w) => [w.id, w.shape.text ?? ""])));
  const countWord = addedNotes.length === 1 ? "1 note" : `${addedNotes.length} notes`;
  const goIds = (frameId ? [frameId] : addedNotes.map((n) => n.id)).slice(0, 12).join(",");

  return {
    board: { id: ref.id, title: ref.title },
    ...(frameId ? { frame: { id: frameId, title: frameTitle } } : {}),
    notes: addedNotes,
    open: {
      app: "dev.mini.canvas",
      view: "main",
      params: { ...(ref.id !== MAIN_ID ? { board: ref.id } : {}), go: goIds },
    },
    undo: {
      action: "canvas.notes.undo.v1",
      input: { board: ref.id, shapes: shapeDigests },
      title: `Take the ${countWord} off the board again`,
    },
  };
}

/** `canvas.notes.undo.v1`: take back notes/frame added by the Agent when nothing inside them changed since. */
export async function undoBoardNotes(ctx: WorkerCtx, input: unknown, now: number) {
  const { board, shapes } = given(input);
  const expected = given(shapes);
  const ids = Object.keys(expected);
  if (typeof board !== "string" || !board.trim() || !ids.length || !ids.every(isAgentShape)) {
    throw invalid("These board notes cannot be taken back from here.");
  }
  const ref = await resolveBoard(ctx, board);
  for (let n = 1; n <= TRIES; n++) {
    const meta = await metaOf(ctx, ref.prefix), read = await readRoomEntries(ctx, ref.prefix), mine = toTakeBack(docOf(read.ids, read.values), ids, expected);
    if (!mine.length) return { removed: false };
    if (await writeRoomShapes(ctx, ref.prefix, mine.map((id) => ({ id, shape: null })), now, meta)) return { removed: true };
  }
  throw fail("conflict", "The board is being changed right now, so nothing was removed. Try again.");
}

/** Those of the added shapes that are still on the board. Refused when one of them says something else now, or holds something of the person's. */
function toTakeBack(doc: Doc, ids: readonly string[], expected: Record<string, unknown>): ShapeId[] {
  const mine = ids.filter((id): id is ShapeId => doc.has(id as ShapeId));

  const mineSet = new Set<ShapeId>(mine);
  for (const id of mine) {
    const s = doc.get(id);
    const currentText = isBox(s) ? (s.text ?? "") : "";
    if (!isStill({ [id]: expected[id] }, { [id]: currentText })) {
      throw fail("conflict", "A note or frame was changed since, so nothing was removed. Edit it in Canvas.");
    }
  }
  // If the person placed any of their own shapes inside a frame the Agent made, keep the whole frame.
  for (const [id, shape] of doc) {
    if (mineSet.has(id) || !isBox(shape)) continue;
    if (shape.parent.id !== "root" && mineSet.has(shape.parent.id)) {
      throw fail("conflict", "Something was added to the frame since, so nothing was removed. Edit it in Canvas.");
    }
  }

  return mine;
}
