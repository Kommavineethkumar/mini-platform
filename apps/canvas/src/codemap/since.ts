// "See what changed" for a map of code that was drawn from the Editor: the Editor says how the files stand now (`editor.code.map.v1`), and
// this compares it with the cards and arrows of the map as they are on the board. Pure. "Bring it up to date" moves nothing: new cards
// stand near what they are joined to, cards of files that are gone are dimmed and say so, and it is one step of Undo.
import { isCodeSource, type SourceRef } from "@mini/sdk";
import { between } from "../fractional";
import { attached, edgePos, isBox, isConnector, type BoxShape, type Connector, type DocOp, type ParentId, type Rect, type ShapeId } from "../model";
import type { Layout } from "../spatial";
import { codeOf, partsOf, type CodeFace } from "./look";

export const MAP_ACTION = "editor.code.map.v1";
export interface MapAsk { kind: "file" | "folder"; path: string }
export interface MapNow { files: { path: string; names: string; uses: string[] }[]; gone: string[]; circles: number; whole: boolean }

/** What a frame's map was drawn of, or null when it is no map or its place may not stand on this board. */
export function mapOf(s: unknown): MapAsk | null {
  const b = s as BoxShape | undefined, of = b?.kind === "frame" ? (b.code as { as?: unknown; of?: Partial<MapAsk> } | undefined) : undefined;
  return of?.as === "map" && (of.of?.kind === "file" || of.of?.kind === "folder") && typeof of.of.path === "string" && of.of.path.length <= 1024 ? { kind: of.of.kind, path: of.of.path } : null;
}
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 400 && v.every((x) => typeof x === "string" && x.length <= 1024);
export function readNow(v: unknown): MapNow | null {
  const r = v as Partial<MapNow> | null | undefined;
  if (!r || !Array.isArray(r.files) || r.files.length > 200 || !texts(r.gone) || typeof r.circles !== "number") return null;
  return r.files.every((f) => f && typeof f.path === "string" && !!f.path && typeof f.names === "string" && texts(f.uses)) ? { files: r.files.map((f) => ({ path: f.path, names: f.names.slice(0, 300), uses: f.uses })), gone: r.gone, circles: r.circles, whole: r.whole === true } : null;
}

export interface Since {
  /** Files the map has no card for. */
  fresh: MapNow["files"];
  /** Cards that say more than they did: the file is not there now, or (`left`) it is, and has nothing to do with the others any more. */
  gone: ShapeId[]; left: ShapeId[];
  /** Cards that were marked gone and are back. */
  back: ShapeId[];
  /** Arrows by the paths they join. */
  add: [string, string][]; drop: { id: ShapeId; /** Only one of its two heads. */ keep?: "to" | "from" }[];
}
/** The file cards of a map, by path. A copy of a card counts once. */
export function cardsOf(layout: Layout, map: ShapeId, of: (id: ShapeId) => SourceRef | null): Map<string, ShapeId> {
  const out = new Map<string, ShapeId>(), walk = (p: ShapeId) => { for (const id of layout.tree.children.get(p) ?? []) { const s = layout.doc.get(id), from = codeOf(s)?.as === "file" ? of(id) : null; if (isCodeSource(from) && !out.has(from.path)) out.set(from.path, id); if (s?.kind === "frame") walk(id); } };
  walk(map);
  return out;
}

export function sinceDrawn(layout: Layout, map: ShapeId, of: (id: ShapeId) => SourceRef | null, now: MapNow): Since {
  const cards = cardsOf(layout, map, of), files = new Map(now.files.map((f) => [f.path, f])), pathOf = new Map([...cards].map(([p, id]) => [id, p])), missing = new Set(now.gone);
  const face = (id: ShapeId) => codeOf(layout.doc.get(id));
  const gone = [...cards].flatMap(([p, id]) => (missing.has(p) && face(id)?.now !== "gone" ? [id] : [])), left = now.whole ? [...cards].flatMap(([p, id]) => (!missing.has(p) && !files.has(p) && face(id)?.now !== "left" ? [id] : [])) : [];
  const back = [...cards].flatMap(([p, id]) => (files.has(p) && (face(id)?.now === "gone" || face(id)?.now === "left") ? [id] : []));
  const want = new Set(now.files.flatMap((f) => f.uses.map((u) => `${f.path}\n${u}`))), have = new Set<string>(), drop: Since["drop"] = [];
  for (const [id, s] of layout.doc) {
    if (!isConnector(s) || !attached(s.from) || !attached(s.to)) continue;
    const a = pathOf.get(s.from.shape), b = pathOf.get(s.to.shape);
    // Arrows of a card that is gone stay with it, dimmed as it is: they say what it was joined to.
    if (!a || !b || !files.has(a) || !files.has(b)) continue;
    const to = s.toHead === "arrow", from = s.fromHead === "arrow", okTo = want.has(`${a}\n${b}`), okFrom = want.has(`${b}\n${a}`);
    if (to) have.add(`${a}\n${b}`);
    if (from) have.add(`${b}\n${a}`);
    if ((to && !okTo && !(from && okFrom)) || (from && !okFrom && !(to && okTo))) drop.push({ id });
    else if (to && from && okTo !== okFrom) drop.push({ id, keep: okTo ? "to" : "from" });
  }
  return { fresh: now.files.filter((f) => !cards.has(f.path)), gone, left, back, add: [...want].filter((k) => !have.has(k)).map((k): [string, string] => { const [a = "", b = ""] = k.split("\n"); return [a, b]; }), drop };
}
export const isSame = (s: Since): boolean => !(s.fresh.length + s.gone.length + s.left.length + s.back.length + s.add.length + s.drop.length);

const base = (p: string): string => p.slice(p.lastIndexOf("/") + 1), dir = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
/** "2 files new and 1 gone since you drew it", or "3 arrows changed since you drew it" when that is all. */
export function sinceWords(s: Since): string {
  const out = [...(s.fresh.length ? [`${many(s.fresh.length, "file")} new`] : []), ...(s.gone.length ? [s.fresh.length ? `${s.gone.length} gone` : `${many(s.gone.length, "file")} gone`] : []), ...(s.left.length ? [`${many(s.left.length, "file")} not joined to it any more`] : []), ...(s.back.length ? [`${many(s.back.length, "file")} back`] : [])];
  const arrows = s.add.length + s.drop.length, last = out.pop() ?? `${many(arrows, "arrow")} changed`;
  return `${out.length ? `${out.join(", ")} and ${last}` : last} since you drew it`;
}
/** Which files, by name, a few of each, and the arrows beside them. */
export function sinceNames(s: Since, layout: Layout): string {
  const some = (word: string, names: string[]) => (names.length ? [`${word}: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}.`] : []), named = (ids: readonly ShapeId[]) => ids.map((id) => partsOf((layout.doc.get(id) as BoxShape | undefined)?.text ?? "").name);
  return [...some("New", s.fresh.map((f) => base(f.path))), ...some("Gone", named(s.gone)), ...(s.add.length + s.drop.length && s.fresh.length + s.gone.length + s.left.length + s.back.length ? [`${many(s.add.length + s.drop.length, "arrow")} changed.`] : [])].join(" ") || "Bringing it up to date moves nothing.";
}

const GAP = 28, CARD_H = 54;
const over = (a: Rect, b: Rect, gap: number): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** The ops that bring a map up to date. `nextId` gives a new shape's id. */
export function sinceOps(layout: Layout, map: ShapeId, of: (id: ShapeId) => SourceRef | null, now: MapNow, s: Since, nextId: () => ShapeId): { ops: DocOp[]; added: ShapeId[] } {
  const { doc, tree } = layout, outer = doc.get(map) as BoxShape, cards = cardsOf(layout, map, of), ops: DocOp[] = [], added: ShapeId[] = [], last = new Map<ParentId, string>();
  const pos = (p: ParentId): string => { const prev = last.get(p), next = prev ? between(prev, null) : edgePos(doc, tree, p, "front"); last.set(p, next); return next; };
  const face = (id: ShapeId, now: CodeFace["now"]) => { const { now: _, ...rest } = codeOf(doc.get(id)) ?? { as: "file" as const }; ops.push({ op: "update", id, patch: { code: now ? { ...rest, now } : rest } }); };
  for (const id of s.gone) face(id, "gone");
  for (const id of s.left) face(id, "left");
  for (const id of s.back) face(id, undefined);
  // What was new the last time is not any more.
  for (const [, id] of cards) if (codeOf(doc.get(id))?.now === "new") face(id, undefined);

  // Where cards stand in the map's own space, and the folders by path.
  const boxIn = new Map<ShapeId, Rect>(), folder = new Map<string, ShapeId>(), taken: Rect[] = [];
  const walk = (p: ShapeId, x: number, y: number) => { for (const id of tree.children.get(p) ?? []) { const c = doc.get(id); if (!isBox(c)) continue; const b = { x: x + c.x, y: y + c.y, w: c.w, h: c.h }; boxIn.set(id, b); if (c.kind === "frame") walk(id, b.x, b.y); else taken.push(b); } };
  walk(map, 0, 0);
  for (const [path, id] of cards) { const parent = tree.parents.get(id); if (parent && parent !== "root" && !folder.has(dir(path))) folder.set(dir(path), parent); }
  const w0 = Math.max(148, ...[...cards.values()].map((id) => boxIn.get(id)?.w ?? 0)), uses = new Map(now.files.map((f) => [f.path, f.uses])), one = !(tree.children.get(map) ?? []).some((id) => doc.get(id)?.kind === "frame");
  let wide = outer.w, tall = outer.h;
  const place = new Map<string, { id: ShapeId; b: Rect }>(), where = (p: string): Rect | undefined => place.get(p)?.b ?? boxIn.get(cards.get(p) as ShapeId);
  for (const f of s.fresh) {
    const near = [...f.uses, ...now.files.flatMap((g) => (g.uses.includes(f.path) ? [g.path] : []))].flatMap((p) => { const b = where(p); return b ? [b] : []; }), home = folder.get(dir(f.path)), room = home && home !== map ? boxIn.get(home) : undefined;
    const at = near.length ? { x: near.reduce((n, b) => n + b.x, 0) / near.length, y: near.reduce((n, b) => n + b.y, 0) / near.length } : { x: 32, y: outer.h - 32 - CARD_H };
    // A free place in its folder's frame, the nearest to what it is joined to; else at the side of the map, which grows for it.
    let best: Rect | null = null, least = Number.POSITIVE_INFINITY;
    if (room) for (let y = room.y + 20; y + CARD_H + 20 <= room.y + room.h; y += 12) for (let x = room.x + 20; x + w0 + 20 <= room.x + room.w; x += 12) {
      const b = { x, y, w: w0, h: CARD_H }, far = Math.hypot(x - at.x, y - at.y);
      if (far < least && !taken.some((t) => over(b, t, 16))) { best = b; least = far; }
    }
    if (!best) { best = { x: outer.w + GAP / 2, y: Math.max(52, Math.round(at.y)), w: w0, h: CARD_H }; // Never beside what it is joined to, or its line would run over what stands between them.
      const level = (t: Rect) => Math.abs(t.y - (best as Rect).y) < CARD_H + 8;
      for (let i = 0; i < 80; i++) { const hit = taken.find((t) => over(best as Rect, t, 20)) ?? near.find(level); if (!hit) break; best = { ...best, y: hit.y + hit.h + 24 }; } }
    const inside = room && best.x + best.w <= room.x + room.w ? home : undefined, parent = inside ?? map, o = inside ? (room as Rect) : { x: 0, y: 0 }, like = [...cards].find(([p]) => dir(p) === dir(f.path))?.[1], fill = like ? (doc.get(like) as BoxShape).fill : one ? "progress" : "neutral", id = nextId();
    // Outside its folder's frame it says which folder it is in.
    const sub = inside || like || !dir(f.path) ? f.names : [dir(f.path), f.names].filter(Boolean).join(" · ");
    ops.push({ op: "create", id, shape: { kind: "rect", parent: { id: parent, pos: pos(parent) }, x: Math.round(best.x - o.x), y: Math.round(best.y - o.y), w: best.w, h: best.h, rot: 0, fill, stroke: fill, text: sub ? `${base(f.path)}\n${sub}` : base(f.path), code: { as: "file", now: "new" } satisfies CodeFace, source: { kind: "file", path: f.path, line: 1 } } });
    place.set(f.path, { id, b: best }); taken.push(best); added.push(id);
    wide = Math.max(wide, best.x + best.w + 32); tall = Math.max(tall, best.y + best.h + 32);
  }
  for (const d of s.drop) {
    const c = doc.get(d.id) as Connector;
    if (!d.keep) ops.push({ op: "delete", id: d.id });
    else ops.push({ op: "update", id: d.id, patch: d.keep === "to" ? { fromHead: "none", stroke: "neutral" } : { fromHead: "none", toHead: "arrow", from: c.to, to: c.from, stroke: "neutral", ...(Array.isArray(c.via) ? { via: [...(c.via as unknown[])].reverse() } : {}) } });
  }
  const done = new Set<string>();
  for (const [a, b] of s.add) {
    if (done.has(`${a}\n${b}`)) continue;
    const A = where(a), B = where(b), from = place.get(a)?.id ?? cards.get(a), to = place.get(b)?.id ?? cards.get(b);
    if (!A || !B || !from || !to) continue;
    const both = !!uses.get(b)?.includes(a), there = both ? [...doc].find(([, c]) => isConnector(c) && attached(c.from) && attached(c.to) && c.from.shape === to && c.to.shape === from)?.[0] : undefined;
    // The other way is drawn already: that arrow gets its second head.
    if (there) { ops.push({ op: "update", id: there, patch: { fromHead: "arrow", stroke: "danger" } }); continue; }
    if (both) done.add(`${b}\n${a}`);
    const apart = Math.abs(A.y - B.y) >= CARD_H + 8, down = A.y <= B.y, id = nextId(), pa = tree.parents.get(from), pb = tree.parents.get(to), parent = pa && pa === pb ? pa : map;
    ops.push({ op: "create", id, shape: { kind: "connector", parent: { id: parent, pos: pos(parent) }, from: { shape: from, side: apart ? (down ? "bottom" : "top") : "auto" }, to: { shape: to, side: apart ? (down ? "top" : "bottom") : "auto" }, route: "elbow", fromHead: both ? "arrow" : "none", toHead: "arrow", stroke: both ? "danger" : "neutral", ...(apart ? { via: [] } : {}) } });
  }
  const text = outer.text?.replace(/, \d+ files?(?= · |$)/, `, ${many(now.files.length, "file")}`).replace(/ · \d+ circles?$/, "") ?? "", named = `${text}${now.circles ? ` · ${many(now.circles, "circle")}` : ""}`;
  if (wide > outer.w || tall > outer.h || named !== outer.text) ops.push({ op: "update", id: map, patch: { ...(wide > outer.w ? { w: Math.round(wide) } : {}), ...(tall > outer.h ? { h: Math.round(tall) } : {}), ...(named !== outer.text ? { text: named } : {}) } });
  return { ops, added };
}
