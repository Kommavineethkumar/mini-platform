// "Move or copy to another workspace" (docs/design/move-work.md), what a board is while it is on its way, and how it reads on the other
// side. Pure: steps.ts has the storage.
//
// A card of a task or a note, and the way back to where words came from, name no workspace: they are of the board's own. So on the way
// each is told which one that was, and opens there. Where nobody but this person could open one, because it leads to something of their
// own, it becomes the plain box with its words that a team's board always has (things.ts, shapeSource.ts).
import type { Context } from "@mini/types";
import { COLLAB_LIMITS } from "@mini/types";
import type { MoveParcel } from "@mini/types/moveWork";
import { cleanTitle } from "../boards";
import { ROOM_MAX } from "../collab";
import { stable } from "../duplicate";
import { withoutMadeIn } from "../madeIn";
import { buildTree, isBox, isConnector, isShapeId, validShape, type Doc, type Shape, type ShapeId } from "../model";
import { marked, partOf, pieceOf } from "../parts";
import { pictureOf } from "../pictures";
import { hasNotes } from "../speakerNotes";
import { thingOf } from "../things";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** An entry of a room as it is stored. */
export type Row = [id: string, value: unknown];
/** The parcel's `body`. */
export interface BoardBody {
  v: 1; title: string;
  /** The team had it. */
  team: boolean;
  shapes: [ShapeId, Shape][];
  /** Where shapes of a team's board came from, which only this device knows (shapeSource.ts). */
  held: Row[];
  /** Its named versions and its history, only of a board this person had alone. */
  saved: Row[]; past: Row[];
}
const rowsOf = (v: unknown, most: number): Row[] => (Array.isArray(v) ? v.filter((r): r is Row => Array.isArray(r) && typeof r[0] === "string" && r[0].length > 0 && r[0].length <= 64 && isObj(r[1])).slice(0, most).map((r) => [r[0], r[1]]) : []);
/** What was handed over, read again. One shape that is none, and it is no board: nothing is left out unsaid. */
export function bodyOf(v: unknown): BoardBody | null {
  if (!isObj(v) || v.v !== 1 || !Array.isArray(v.shapes) || v.shapes.length > ROOM_MAX) return null;
  const shapes = v.shapes as [ShapeId, Shape][];
  if (!shapes.every((r) => Array.isArray(r) && isShapeId(r[0]) && validShape(r[0], r[1]) === null)) return null;
  return { v: 1, title: cleanTitle(typeof v.title === "string" ? v.title : "") || "Board", team: v.team === true, shapes, held: rowsOf(v.held, ROOM_MAX), saved: rowsOf(v.saved, COLLAB_LIMITS.roomEntries), past: rowsOf(v.past, COLLAB_LIMITS.roomEntries) };
}

/** The same for two boards with the same name and the same shapes, whoever stored them and in whatever order. It is no secret: the words can't be read from it. */
export function stateOf(title: string, doc: Doc): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  const add = (t: string) => { for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c ^ (a >>> 13), 0x01000193); } };
  add(`${title}\n`);
  for (const id of [...doc.keys()].sort()) add(`${id}=${stable(doc.get(id))}\n`);
  return `b${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

// ---------------------------------------------------------------- its links

export interface Way {
  from: Context; here: Context;
  /** Everyone in the team workspace has it there. */
  team: boolean;
}
const same = (p: Record<string, unknown>, c: Context): boolean => p.workspace === c.workspace && (p.project ?? "") === (c.project ?? "");
/** The same thing, named from there. One that is in that very workspace is at home again. */
function placed(v: Record<string, unknown>, way: Way): Record<string, unknown> {
  const { place, ...rest } = v, at = isObj(place) ? place : { workspace: way.from.workspace, ...(way.from.project ? { project: way.from.project } : {}) };
  return same(at, way.here) ? rest : { ...rest, place: at };
}
const isPage = (source: unknown): boolean => isObj(source) && source.kind === "page";
/** The links of one shape as they read there. */
export function linked<S extends Shape>(s: S, way: Way): S {
  if (!isBox(s) || (s.thing === undefined && s.source === undefined)) return s;
  const { thing, source, ...rest } = s;
  // On a team's board a card is live only when everyone there may have it, and of a team's own things a task is (things.ts).
  const card = isObj(thing) && (!way.team || (!!way.from.account && !!thingOf(s, true))) ? placed(thing, way) : undefined;
  const back = isPage(source) ? source : isObj(source) && !way.team ? placed(source, way) : undefined;
  return { ...rest, ...(card ? { thing: card } : {}), ...(back ? { source: back } : {}) } as unknown as S;
}
/** A moment of its past (history.ts), with the links of the shapes it holds. */
const pastThere = ([id, m]: Row, way: Way): Row => {
  const set = isObj(m) && isObj(m.set) ? m.set : null;
  return [id, set ? { ...(m as object), set: Object.fromEntries(Object.entries(set).map(([k, s]) => [k, isObj(s) ? linked(s as unknown as Shape, way) : s])) } : m];
};

/** The board as it is there. Always the same for the same body and way, so asking twice makes one board. */
export function boardThere(body: BoardBody, way: Way): { doc: Map<ShapeId, Shape>; saved: Row[]; past: Row[] } {
  const doc = new Map(body.shapes), w = { doc, tree: buildTree(doc) }, all = new Set(doc.keys()), held = new Map(way.team ? [] : body.held);
  // The marks of an app made from a frame and of a part's original are of the first workspace, as for any copy (duplicate.ts).
  const there = new Map([...doc].map(([id, s]) => {
    const own = body.team ? asShared(s) : s, source = held.get(id);
    return [id, linked(marked(w, id, withoutMadeIn(source && isBox(own) && own.source === undefined ? { ...own, source } : own), all), way)] as const;
  }));
  return { doc: there, saved: way.team ? [] : body.saved.map((r) => pastThere(r, way)), past: way.team ? [] : body.past.map((r) => pastThere(r, way)) };
}
/** A shape of a team's board without what should not be on one: another build may have written it, and it is about somebody else's computer. */
function asShared(s: Shape): Shape {
  if (!isBox(s) || ((s.thing === undefined || thingOf(s, true)) && (s.source === undefined || isPage(s.source)))) return s;
  const { thing, source, ...rest } = s;
  return { ...rest, ...(thingOf(s, true) ? { thing } : {}), ...(isPage(source) ? { source } : {}) } as Shape;
}

// ---------------------------------------------------------------- what the window says

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v) ?? "").length;
const count = (n: number, one: string, more = `${one}s`): string[] => (n ? [n === 1 ? `1 ${one}` : `${n} ${more}`] : []);
/** What one call from Mini's window carries is 8 MB: well inside it, with what is said round the board. */
const BODY_MOST = 6_500_000;
/** A link grows by its workspace's name. */
const LINK_BYTES = 260;

export interface Said { key: string; shared: boolean; mark: string; copyOnly?: string }
/** What goes along, or null when it is more than one call carries. Its past is left behind first. */
export function parcelOf(whole: BoardBody, from: Context, said: Said): MoveParcel | null {
  let body = whole, size = bytes(whole.shapes) + bytes(whole.held);
  const short: string[] = [];
  for (const k of ["saved", "past"] as const) {
    const more = bytes(whole[k]);
    if (size + more <= BODY_MOST) { size += more; continue; }
    body = { ...body, [k]: [] };
    short.push(k === "saved" ? "Named versions, too large to go along" : "Earlier versions, too large to go along");
  }
  if (size > BODY_MOST) return null;
  const doc = new Map(body.shapes), shapes = [...doc.values()].map((s) => (body.team ? asShared(s) : s)), boxes = shapes.filter(isBox);
  const leads = (v: unknown): boolean => isObj(v) && (!isObj(v.place) || same(v.place, from));
  const things = boxes.filter((s) => isObj(s.thing) && leads(s.thing)), tasks = things.filter((s) => thingOf(s, true));
  const sources = boxes.filter((s) => isObj(s.source) && !isPage(s.source) && leads(s.source)).length + body.held.length;
  // Of a personal workspace all of them lead to the person's own things. In a team's, a task is everyone's and the rest is theirs alone.
  const own = !from.account, others = own ? 0 : things.length - tasks.length + sources, linksHere = own ? things.length + sources : tasks.length;
  const pictures = boxes.filter((s) => pictureOf(s)).length, plain = boxes.length - pictures, lines = shapes.filter(isConnector).length;
  const made = boxes.some((s) => s.madeIn || s.talk || s.review), parts = shapes.some((s) => partOf(s) || pieceOf(s));
  const large = shapes.length > ROOM_MAX || bytes(body.shapes) + (things.length + sources) * LINK_BYTES > COLLAB_LIMITS.roomBytes * 0.98 || shapes.some((s) => bytes(s) + LINK_BYTES > COLLAB_LIMITS.entryBytesMax);
  return {
    key: said.key, title: body.title, kind: "board", shared: said.shared, mark: said.mark,
    goes: [...count(plain, "shape"), ...count(pictures, "picture"), ...count(lines, "line"), ...(hasNotes(doc) ? ["Speaker notes"] : [])],
    mine: [...(body.saved.length || body.past.length ? ["Earlier versions"] : []), ...count(others, "link to a thing only you can open", "links to things only you can open")],
    stays: [
      ...(body.team ? ["Comments and chat", "Earlier versions", "Workshops and tasks made from it"] : short),
      ...(made ? ["Which apps were made from its frames"] : []), ...(parts ? ["The parts its copies follow"] : []),
    ],
    linksHere, ...(said.copyOnly ? { copyOnly: said.copyOnly } : {}), ...(said.shared ? { away: "Moving takes it from everyone here. Undo, right after the move, brings it back." } : {}), ...(large ? { notTeam: "This board is too large to share with everyone." } : {}), body,
  };
}
