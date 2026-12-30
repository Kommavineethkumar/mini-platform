// What the Editor puts on a board (Labs there, `labsCodeMap`; docs/design/cross-app-flow.md, "Code from the Editor"): a map of some files,
// laid out by the Editor, or some lines of one file. One press there opens Canvas with `fromEditor` in its view params. Everything in it
// is another app's words: only the fields below are read, each cut to a size, and what does not read refuses the whole with a sentence.
// Pure; useCodeArrival.ts opens the board it goes on and writes it.
import { isCodeSource, parseSource, type SourceRef } from "@mini/sdk";
import { isOwnBoard } from "../boards";
import { between } from "../fractional";
import { ARRIVAL_SPACE, cut, HANDOFF_MAX_AGE_MS, line } from "../handoff";
import { edgePos, MAX_TEXT, type BoxShape, type Connector, type Doc, type DocOp, type Fill, type ParentId, type Rect, type ShapeId, type Tree } from "../model";
import { cutText } from "../textLayout";
import { CODE, CODE_AS, type CodeFace } from "./look";
import { type MapAsk, mapOf } from "./since";
import { MAX_VIA } from "./way";

export const CODE_KEY = "fromEditor";
export const CODE_LIMITS = { cards: 140, frames: 60, arrows: 1500, name: 200, sub: 400, code: 3200, span: 60_000 } as const;
const TINTS: readonly Fill[] = ["progress", "ok", "private", "accent", "neutral"], ID = /^[a-z0-9]{8,40}$/;

interface Put extends Rect { fill: Fill }
export interface MapCard extends Put { as: CodeFace["as"]; main: boolean; name: string; sub: string; frame: number; source: SourceRef | null }
export interface MapFrame extends Put { name: string }
export interface MapArrow { from: number; to: number; circle: boolean; both: boolean; via: [number, number][] }
export interface CodeMapIn { kind: "map"; title: string; cards: MapCard[]; frames: MapFrame[]; arrows: MapArrow[]; w: number; h: number; /** What it was drawn of, so it can be compared later (since.ts). */ of: MapAsk | null }
export interface CodeLinesIn { kind: "lines"; title: string; /** "src/prices.ts, lines 12–18": where they are, for a board of one's own. */ place: string; /** The same without its folders, for a board others open. */ short: string; text: string; source: SourceRef | null }
export interface CodeArrival {
  id: string;
  /** Its own board: `board` is the one to go on (made when it is not there), `title` the name of a new one. Else the board of this place. */
  own: { board?: string; title: string } | null;
  what: CodeMapIn | CodeLinesIn;
}
export type CodeRead = { ok: true; value: CodeArrival } | { ok: false; reason: string } | null;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= CODE_LIMITS.span;
const whole = (v: unknown, below: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < below;
const words = (v: unknown, max: number): string => (typeof v === "string" ? cut(line(v.slice(0, max * 4)), max) : "");
const boxOf = (r: Record<string, unknown>): Put | null => { const { x, y, w, h } = r; return num(x) && num(y) && num(w) && num(h) && w >= 8 && h >= 8 ? { x, y, w, h, fill: TINTS.find((t) => t === r.tint) ?? "neutral" } : null; };
const codeSource = (v: unknown): SourceRef | null => { const s = parseSource(v); return isCodeSource(s) ? s : null; };

function readMap(m: Record<string, unknown>, title: string): CodeMapIn | null {
  if (!Array.isArray(m.cards) || !Array.isArray(m.frames) || !Array.isArray(m.arrows) || !num(m.w) || !num(m.h) || m.w <= 0 || m.h <= 0) return null;
  if (!m.cards.length || m.cards.length > CODE_LIMITS.cards || m.frames.length > CODE_LIMITS.frames || m.arrows.length > CODE_LIMITS.arrows) return null;
  const frames = m.frames.map((v: unknown): MapFrame | null => { const r = rec(v), b = r && boxOf(r), name = words(r?.name, CODE_LIMITS.name); return b && name ? { ...b, name } : null; });
  const cards = m.cards.map((v: unknown): MapCard | null => {
    const r = rec(v), b = r && boxOf(r), name = words(r?.name, CODE_LIMITS.name), as = CODE_AS.find((a) => a === r?.as && a !== "lines");
    return r && b && name && as && (r.frame === -1 || whole(r.frame, frames.length)) ? { ...b, as, name, sub: words(r.sub, CODE_LIMITS.sub), frame: r.frame, main: r.main === true, source: codeSource(r.source) } : null;
  });
  const arrows = m.arrows.map((v: unknown): MapArrow | null => {
    const r = rec(v), via: unknown = r?.via;
    if (!r || !whole(r.from, cards.length) || !whole(r.to, cards.length) || r.from === r.to || !Array.isArray(via) || via.length > MAX_VIA || !via.every((p) => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]))) return null;
    return { from: r.from, to: r.to, circle: r.circle === true, both: r.both === true, via: via as [number, number][] };
  });
  return frames.every((f) => f !== null) && cards.every((c) => c !== null) && arrows.every((a) => a !== null) ? { kind: "map", title, cards, frames, arrows, w: m.w, h: m.h, of: mapOf({ kind: "frame", code: { as: "map", of: m.of } }) } : null;
}

/** What the Editor asks for, read from view params: null when they carry nothing from it. */
export function readCodeArrival(params: unknown, now: number): CodeRead {
  const p = rec(params);
  if (!p || !(CODE_KEY in p)) return null;
  const r = rec(p[CODE_KEY]), no = (why: string): CodeRead => ({ ok: false, reason: `${why} Try again from the Editor.` });
  const title = words(r?.title, CODE_LIMITS.name);
  if (r?.v !== 1 || typeof r.id !== "string" || !ID.test(r.id) || !title) return no("Canvas could not read what was sent.");
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || Math.abs(now - r.at) > HANDOFF_MAX_AGE_MS) return no("That was sent a while ago, so Canvas left the board as it is.");
  const own = rec(r.own), map = rec(r.map), code = rec(r.lines);
  let what: CodeArrival["what"] | null = null;
  if (map) what = readMap(map, title);
  else if (code && typeof code.text === "string" && code.text.trim() && code.text.length <= CODE_LIMITS.code) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
    const text = code.text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ");
    what = { kind: "lines", title, place: words(code.place, 300), short: words(code.short, 300), text, source: codeSource(code.source) };
  }
  if (!what) return no("Canvas could not read what was sent.");
  return { ok: true, value: { id: r.id, own: own ? { title: words(own.title, 80) || title, ...(isOwnBoard(own.board) ? { board: own.board } : {}) } : null, what } };
}

/** How many shapes it adds. */
export const codeSize = (w: CodeArrival["what"]): number => (w.kind === "lines" ? 1 : 1 + w.cards.length + w.frames.length + w.arrows.length);

export interface CodeTarget { doc: Doc; tree: Tree; beside: Rect | null; anchor: { x: number; y: number }; nextId: () => ShapeId; /** Other people can open this board. */ shared: boolean }
export interface CodePlaced { ops: DocOp[]; top: ShapeId[]; bounds: Rect }
/** Round the map in its frame; more above, for the names of the folders. */
const PAD = 32, TOP = 52;

/** The width and height a card of lines needs, by its longest line. */
export function linesSize(name: string, place: string, code: readonly string[]): { w: number; h: number } {
  const most = Math.max(...code.map((l) => l.replace(/\t/g, "  ").length), 1);
  return { w: Math.round(Math.min(680, Math.max(260, most * CODE.size * 0.62 + 32, name.length * 8 + 28, place.length * 6.4 + 28))), h: CODE.top + Math.min(code.length, 40) * CODE.line + CODE.foot };
}

/** The shapes, in one step of Undo: to the right of what is on the board, or in the middle of an empty one. */
export function codeOps(what: CodeArrival["what"], t: CodeTarget): CodePlaced {
  const last = new Map<ParentId, string>(), pos = (parent: ParentId): string => { const prev = last.get(parent), next = prev ? between(prev, null) : parent === "root" ? edgePos(t.doc, t.tree, "root", "front") : between(null, null); last.set(parent, next); return next; };
  const gap = what.kind === "lines" ? 48 : ARRIVAL_SPACE, at = (w: number, h: number) => (t.beside ? { x: Math.round(t.beside.x + t.beside.w + gap), y: Math.round(t.beside.y) } : { x: Math.round(t.anchor.x - w / 2), y: Math.round(t.anchor.y - h / 2) });
  const ops: DocOp[] = [], make = (kind: "frame" | "rect", parent: ParentId, b: Rect, fill: Fill, stroke: Fill, text: string, more: Partial<BoxShape> = {}): ShapeId => {
    const id = t.nextId();
    ops.push({ op: "create", id, shape: { kind, parent: { id: parent, pos: pos(parent) }, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), rot: 0, fill, stroke, ...(text ? { text: cutText(text, MAX_TEXT) } : {}), ...more } });
    return id;
  };
  if (what.kind === "lines") {
    const place = t.shared ? what.short || what.place : what.place, code = what.text.split("\n"), size = linesSize(what.title, place, code), o = at(size.w, size.h);
    const id = make("rect", "root", { ...o, ...size }, "neutral", "neutral", `${what.title}\n${place}\n\n${what.text}`, { code: { as: "lines" } satisfies CodeFace, ...(what.source ? { source: what.source } : {}) });
    return { ops, top: [id], bounds: { ...o, ...size } };
  }
  const size = { w: what.w + PAD * 2, h: what.h + TOP + PAD }, o = at(size.w, size.h), outer = make("frame", "root", { ...o, ...size }, "neutral", "none", what.title, what.of && !t.shared ? { code: { as: "map", of: what.of } } : {});
  // One folder needs no frame inside the frame: the map's name says which.
  const framed = what.frames.length > 1, frames = framed ? what.frames.map((f) => make("frame", outer, { ...f, x: f.x + PAD, y: f.y + TOP }, "neutral", f.fill, f.name)) : [];
  const home = (c: MapCard | undefined): { id: ShapeId; x: number; y: number } => { const f = framed && c && c.frame >= 0 ? what.frames[c.frame] : undefined, id = f && c ? frames[c.frame] : undefined; return f && id ? { id, x: f.x, y: f.y } : { id: outer, x: -PAD, y: -TOP }; };
  const cards = what.cards.map((c) => { const f = home(c); return make("rect", f.id, { ...c, x: c.x - f.x, y: c.y - f.y }, c.fill, c.fill, c.sub ? `${c.name}\n${c.sub}` : c.name, { code: { as: c.as, ...(c.main ? { main: true as const } : {}) } satisfies CodeFace, ...(c.source ? { source: c.source } : {}) }); });
  for (const a of what.arrows) {
    const f = what.cards[a.from], g = what.cards[a.to], from = cards[a.from], to = cards[a.to];
    if (!f || !g || !from || !to) continue;
    const in1 = home(f), in2 = home(g), p = in1.id === in2.id ? in1 : { id: outer, x: -PAD, y: -TOP }, down = f.y + f.h / 2 <= g.y + g.h / 2;
    const shape: Connector = {
      kind: "connector", parent: { id: p.id, pos: pos(p.id) }, from: { shape: from, side: down ? "bottom" : "top" }, to: { shape: to, side: down ? "top" : "bottom" },
      route: "elbow", fromHead: a.both ? "arrow" : "none", toHead: "arrow", stroke: a.circle ? "danger" : "neutral", via: a.via.map(([x, y]) => [Math.round(x - p.x), Math.round(y - p.y)]),
    };
    ops.push({ op: "create", id: t.nextId(), shape });
  }
  return { ops, top: [outer], bounds: { ...o, ...size } };
}

/** The notice's second line. */
export function codeSentence(what: CodeArrival["what"]): string {
  if (what.kind === "lines") return "Select it and press Open in Editor to go back to these lines.";
  const n = what.cards.filter((c) => c.as !== "outside").length, one = what.cards.some((c) => c.as === "folder") ? "folder" : "file";
  return `${n === 1 ? `1 ${one}` : `${n} ${one}s`} and ${what.arrows.length === 1 ? "1 arrow" : `${what.arrows.length} arrows`}, each from what uses to what is used.`;
}
