// A board as one file, and back: every shape with all its own fields, so what Canvas saves it reads back exactly.
//
//   { "format": "mini.canvas.board", "v": 1, "title": "Launch plan", "shapes": [["abc:1", { "kind": "sticky", … }], …] }
//
// A file can be sent to anyone, so it holds what a board shared with a team may hold and no more: no people, comments, chat or history (those
// were never on the board), no path or id of something on this computer, and no mark of an app made here. Reading trusts nothing: each shape is
// built again from the fields Canvas knows, checked as a teammate's write is, and one that does not pass is left out and named. Pure.
import { FileRefusal } from "@mini/bring/text";
import { parseSource } from "@mini/sdk";
import { cardOf } from "../cards";
import { codeOf } from "../codemap/look";
import { viaOf } from "../codemap/way";
import { ROOM_MAX } from "../collab";
import { attached, isBox, isConnector, isKnown, isPlaceholderBox, isShapeId, MAX_TEXT, validShape, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../model";
import { pictureOf } from "../pictures";
import { cutText } from "../textLayout";
import { settledMarks } from "../wordStyle";
import { FAR, LARGE, amount, type ReadBoard } from "./making";

export const BOARD_FORMAT = "mini.canvas.board";
export const BOARD_ENDING = "miniboard";
/** What the file never holds, for the person. */
export const NOT_IN_FILE = "Comments, chat and history are not in it.";
/** What one shape may weigh: a room takes no more (`COLLAB_LIMITS.entryBytes`). */
const SHAPE_CHARS = 32 * 1024;

// `true`: goes as it is. `false`: stays here. A field added to a shape has to be given its answer before this builds.
const BOX_FIELDS: Record<keyof BoxShape, boolean> = {
  kind: true, parent: true, x: true, y: true, w: true, h: true, rot: true, fill: true, stroke: true, text: true, textSize: true, textMarks: true, textAlign: true, textPlace: true, textFont: true, mind: true, skip: true, clip: true,
  notes: true, card: true, source: true, page: true, code: true, timeline: true, picture: true, table: true, stack: true, art: true, ink: true, locked: true, hidden: true, weight: true, dash: true, corners: true, sheer: true, shadow: true,
  // About an app, a talk or a thing on this computer.
  notInApp: false, madeIn: false, sketched: false, talk: false, review: false, thing: false,
  // The library a part follows (parts.ts) is this place's own.
  part: false, piece: false,
};
const LINE_FIELDS: Record<keyof Connector, boolean> = {
  kind: true, parent: true, from: true, to: true, route: true, fromHead: true, toHead: true, stroke: true, line: true, text: true, labelAt: true, textSize: true, cable: true, via: true, locked: true, hidden: true,
  curve: true, fromMark: true, toMark: true, weight: true, dash: true, piece: false,
};

const near = (v: number): boolean => Math.abs(v) <= FAR * 10;

/** The shape with only what may go in a file. One of a kind a newer Canvas made goes whole, as it is kept on the board. */
function plain(s: Shape): Shape {
  if (!isKnown(s)) return s;
  const fields: Record<string, boolean> = isConnector(s) ? LINE_FIELDS : BOX_FIELDS, out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) if (fields[k] === true && v !== undefined) out[k] = v;
  if (out.source !== undefined) { const from = parseSource(out.source); if (from?.kind === "page") out.source = from; else delete out.source; }
  // Marks keep the words they were made for beside them: only the words of now go into a file.
  if (out.textMarks !== undefined) { const marks = settledMarks(s as BoxShape); if (marks) out.textMarks = marks; else delete out.textMarks; }
  // How a card of code looks goes along; the folder that a map was drawn of is on this computer, so its frame goes as a plain one.
  if (out.code !== undefined) { const face = codeOf(s); if (face) out.code = { as: face.as, ...(face.main === true ? { main: true } : {}), ...(face.now === "new" || face.now === "gone" || face.now === "left" ? { now: face.now } : {}) }; else delete out.code; }
  if (out.via !== undefined && !viaOf(out.via)?.every((p) => near(p.x) && near(p.y))) delete out.via;
  return out as unknown as Shape;
}

export function writeBoard(doc: Doc, title: string): string {
  return `${JSON.stringify({ format: BOARD_FORMAT, v: 1, title: title.slice(0, 200), shapes: [...doc].map(([id, s]) => [id, plain(s)]) })}\n`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isBoardFile = (v: unknown): boolean => isObj(v) && Object.hasOwn(v, "format") && v.format === BOARD_FORMAT;

/** The shape as it may stand on a board, or why it may not. */
function checked(id: ShapeId, raw: unknown): Shape | string {
  if (!isObj(raw) || JSON.stringify(raw).length > SHAPE_CHARS) return "is too large or is no shape";
  // `JSON.parse` can give an object a key of its own called __proto__: no shape has one.
  if (Object.hasOwn(raw, "__proto__") || validShape(id, raw) !== null) return "is not a shape Canvas can read";
  const s = plain(raw as unknown as Shape);
  if (isBox(s)) {
    if (!near(s.x) || !near(s.y) || s.w > LARGE * 10 || s.h > LARGE * 10) return "stands outside any board";
    const { card: _card, picture: _picture, ...rest } = s;
    // A card or a picture that does not read is drawn as nothing by any Canvas, so it does not come in.
    return { ...rest, parent: { id: s.parent.id, pos: s.parent.pos }, ...(cardOf(s) ? { card: s.card } : {}), ...(pictureOf(s) ? { picture: s.picture } : {}) };
  }
  if (isConnector(s)) return ![s.from, s.to].every((e) => attached(e) || (near(e.x) && near(e.y))) ? "stands outside any board" : { ...s, parent: { id: s.parent.id, pos: s.parent.pos } };
  return isPlaceholderBox(s) ? s : "is not a shape Canvas can read";
}

export function readBoardFile(v: unknown): ReadBoard {
  const file = isObj(v) ? v : {}, shapes = file.shapes, version = file.v;
  if (typeof version === "number" && version > 1) throw new FileRefusal("A newer Canvas saved this board. Update Canvas, then bring it in again.", "packing");
  if (version !== 1 || !Array.isArray(shapes)) throw new FileRefusal("This board file is damaged, so it could not be opened.", "damaged");
  const doc = new Map<ShapeId, Shape>(), left: ReadBoard["left"] = [];
  let newer = 0, over = 0;
  for (const entry of shapes) {
    const [id, raw] = Array.isArray(entry) ? (entry as unknown[]) : [];
    if (doc.size >= ROOM_MAX) { over++; continue; }
    const words = isObj(raw) && typeof raw.text === "string" ? cutText(raw.text, MAX_TEXT) : "";
    if (!isShapeId(id) || doc.has(id)) { left.push({ text: words, reason: "is in the file twice, or has no name" }); continue; }
    const s = checked(id, raw);
    if (typeof s === "string") { left.push({ text: words, reason: s }); continue; }
    if (!isKnown(s)) newer++;
    doc.set(id, s);
  }
  // A line that was tied to something left out has nowhere to go, and a shape whose frame is not here stands on the board.
  for (const [id, s] of doc) {
    if (isConnector(s) && [s.from, s.to].some((e) => attached(e) && !doc.has(e.shape))) { doc.delete(id); left.push({ text: s.text ?? "", reason: "is a line to something that is not in the file" }); }
    else if (s.parent.id !== "root" && doc.get(s.parent.id)?.kind !== "frame") doc.set(id, { ...s, parent: { id: "root", pos: s.parent.pos } });
  }
  const title = typeof file.title === "string" ? file.title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return {
    what: "Board from Canvas", title: title || null, doc, pictures: [], left,
    notes: [
      "Comments, chat and history are not in a board file. Cards from other apps keep only their title.",
      ...(newer ? [`${amount(newer, "shape was", "shapes were")} made by a newer Canvas and show${newer === 1 ? "s" : ""} as a plain box here.`] : []),
      ...(over ? [`A board holds ${ROOM_MAX.toLocaleString("en")} shapes. ${amount(over, "more is", "more are")} left out.`] : []),
    ],
  };
}
