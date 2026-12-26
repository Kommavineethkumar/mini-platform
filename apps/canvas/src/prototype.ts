// A board played as a prototype: its frames are the screens, and a shape on one may lead to another. The link is a field of the shape
// it starts on (`proto`, model.ts), so it moves, copies and goes away with it; the frame it all starts on carries `starts`.
// This file reads and writes both, says where a player goes, and finds what does not add up. Pure: no DOM. The panel, the arrows and
// the player are PrototypePanel.tsx, PrototypeLayer.tsx and PrototypePlayer.tsx, put together by usePrototype.tsx.
import { isHidden } from "./layerFlags";
import { isBox, isShapeId, type BoxShape, type Doc, type DocOp, type ProtoChange, type ProtoLink, type ProtoTrigger, type Rect, type Shape, type ShapeId, type Tree } from "./model";
import { slideOrder } from "./slides";
import type { Layout } from "./spatial";
import type { Pt } from "./tools";

interface World { doc: Doc; tree: Tree }
export const TRIGGERS = [["press", "It is pressed"], ["hover", "The pointer is over it"], ["after", "Some time has passed"], ["key", "A key is pressed"]] as const satisfies readonly (readonly [ProtoTrigger, string])[];
export const CHANGES = [["none", "At once"], ["fade", "Fade"], ["slide", "Slide over"], ["push", "Push away"], ["zoom", "Zoom in"]] as const satisfies readonly (readonly [ProtoChange, string])[];
export const FROM = [["right", "From the right"], ["left", "From the left"], ["bottom", "From below"], ["top", "From above"]] as const;
export const SPEEDS = [[180, "Fast"], [320, "Normal"], [650, "Slow"]] as const;
export type From = NonNullable<ProtoLink["from"]>;
export const NORMAL_MS = 320, AFTER_MS = 1500;
const LONGEST = 60_000, SHORTEST = 100;
/** The changes that come in from a side. */
export const sided = (how: ProtoChange): boolean => how === "slide" || how === "push";
export const NEW_LINK: Omit<ProtoLink, "to"> = { v: 1, on: "press", how: "slide", from: "right", ms: NORMAL_MS };

const one = <T extends string>(list: readonly (readonly [T, string])[], v: unknown): v is T => list.some(([x]) => x === v);
/** The link a shape carries, or undefined for none and for one that does not read. */
export function linkOf(s: Shape | undefined): ProtoLink | undefined {
  if (!isBox(s)) return undefined;
  const l = s.proto as Partial<ProtoLink> | null | undefined;
  if (!l || typeof l !== "object" || l.v !== 1 || !(l.to === "back" || l.to === "start" || isShapeId(l.to)) || !one(TRIGGERS, l.on) || !one(CHANGES, l.how)) return undefined;
  if (l.from !== undefined && !one(FROM, l.from)) return undefined;
  for (const n of [l.after, l.ms]) if (n !== undefined && !(typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= LONGEST)) return undefined;
  return l.key !== undefined && (typeof l.key !== "string" || !l.key || l.key.length > 20) ? undefined : (l as ProtoLink);
}
/** How long a link waits, and how long its change takes. */
export const waitOf = (l: ProtoLink): number => Math.max(SHORTEST, l.after ?? AFTER_MS);
export const lengthOf = (l: ProtoLink): number => (l.how === "none" ? 0 : l.ms ?? NORMAL_MS);

// ------------------------------------------------------------------ screens

const isScreen = (s: Shape | undefined): s is BoxShape => isBox(s) && s.kind === "frame" && !isHidden(s);
/** The frame at the top of the board that `id` is, or stands on. */
export function screenOf({ doc, tree }: World, id: ShapeId): ShapeId | null {
  let at: ShapeId = id;
  for (let p = tree.parents.get(at); p && p !== "root"; p = tree.parents.get(p)) at = p;
  return doc.has(at) && isScreen(doc.get(at)) ? at : null;
}
/** Everything on a screen that leads somewhere, the screen itself included, back to front. */
export function linksOn(w: World, screen: ShapeId): { id: ShapeId; link: ProtoLink }[] {
  const out: { id: ShapeId; link: ProtoLink }[] = [], walk = (id: ShapeId) => {
    const s = w.doc.get(id), link = linkOf(s);
    if (isHidden(s)) return;
    if (link) out.push({ id, link });
    for (const c of w.tree.children.get(id) ?? []) walk(c);
  };
  walk(screen);
  return out;
}
export interface Linked { id: ShapeId; screen: ShapeId | null; link: ProtoLink }
export const allLinks = (w: World): Linked[] => w.tree.order.flatMap((id) => { const link = linkOf(w.doc.get(id)); return link ? [{ id, screen: screenOf(w, id), link }] : []; });
/**
 * The screens of the prototype, in the order of the slides: every frame at the top of the board. One that slides pass over counts
 * only once a link touches it or it is the start, so a frame kept for something else (the original of a part) is not called lost.
 */
export function screensOf(w: World): ShapeId[] {
  const touched = new Set(allLinks(w).flatMap((l) => [l.screen, l.link.to]));
  return slideOrder(w.doc, w.tree).filter((id) => { const s = w.doc.get(id) as BoxShape; return s.skip !== true || s.starts === true || touched.has(id); });
}
/** Where the prototype starts: the frame marked so, else the first screen. `chosen` says which it was. */
export function startOf(w: World): { id: ShapeId; chosen: boolean } | null {
  const screens = screensOf(w), marked = screens.find((id) => (w.doc.get(id) as BoxShape).starts === true), id = marked ?? screens[0];
  return id ? { id, chosen: marked !== undefined } : null;
}

// ------------------------------------------------------------------ changing it

/** Whether `id` can lead somewhere: a shape or a frame that stands on a screen. */
export const linkable = (w: World, id: ShapeId): boolean => isBox(w.doc.get(id)) && screenOf(w, id) !== null;
/** Leads the shape somewhere. What it had besides stays: a new target does not undo the chosen change. */
export function linkOps(w: World, id: ShapeId, patch: Partial<Omit<ProtoLink, "v">>): DocOp[] {
  const s = w.doc.get(id), had = linkOf(s);
  if (!isBox(s) || !linkable(w, id)) return [];
  const next = { ...(had ?? NEW_LINK), ...(had || screenOf(w, id) !== id ? {} : { on: "after" as const, after: AFTER_MS }), ...patch } as ProtoLink;
  if (!next.to || next.to === screenOf(w, id)) return [];
  if (next.on !== "after") delete next.after; else next.after ??= AFTER_MS;
  if (next.on !== "key") delete next.key; else next.key ??= "Enter";
  if (sided(next.how)) next.from ??= "right"; else delete next.from;
  if (next.how === "none") delete next.ms; else next.ms ??= NORMAL_MS;
  return linkOf({ ...s, proto: next }) && JSON.stringify(had) !== JSON.stringify(next) ? [{ op: "update", id, patch: { proto: next } as Partial<Shape> }] : [];
}
export const unlinkOps = (doc: Doc, ids: readonly ShapeId[]): DocOp[] => ids.flatMap((id): DocOp[] => (isBox(doc.get(id)) && (doc.get(id) as BoxShape).proto !== undefined ? [{ op: "update", id, patch: { proto: undefined } as unknown as Partial<Shape> }] : []));
/** Starts the prototype on this frame, and on no other. */
export function startOps({ doc, tree }: World, id: ShapeId): DocOp[] {
  if (!isScreen(doc.get(id)) || tree.parents.get(id) !== "root") return [];
  const others = [...doc].flatMap(([k, s]): DocOp[] => (k !== id && isBox(s) && s.starts === true ? [{ op: "update", id: k, patch: { starts: undefined } as unknown as Partial<Shape> }] : []));
  return [...others, ...((doc.get(id) as BoxShape).starts === true ? [] : [{ op: "update", id, patch: { starts: true } } as DocOp])];
}
/** The link and the start as a copy of the shape has them: to the copy of a frame that was copied with it, and one start on a board. */
export function copiedLink<S extends Shape>(s: S, copyOf: (id: ShapeId) => ShapeId | undefined, startHere: boolean): S {
  if (!("proto" in s) && !("starts" in s)) return s;
  const { starts, ...rest } = s as S & { starts?: boolean }, link = linkOf(s);
  return { ...rest, ...(link && link.to !== "back" && link.to !== "start" ? { proto: { ...link, to: copyOf(link.to) ?? link.to } } : {}), ...(starts === true && startHere ? { starts } : {}) } as unknown as S;
}

// ------------------------------------------------------------------ what does not add up

export interface Checked {
  /** Screens no link leads to from the start, in order. */
  lost: ShapeId[];
  /** Links whose frame is gone, hidden, or no longer at the top of the board. */
  broken: { id: ShapeId; screen: ShapeId | null }[];
  /** Links on shapes that stand on no frame, so the player never shows them. */
  loose: ShapeId[];
  /** Screens with no way on and no way back. */
  ends: ShapeId[];
  links: number;
}
export function check(w: World): Checked {
  const screens = screensOf(w), known = new Set(screens), start = startOf(w), links = allLinks(w), seen = new Set<ShapeId>(), next = start ? [start.id] : [];
  const good = (to: ProtoLink["to"]): boolean => to === "back" || to === "start" || known.has(to);
  for (let id = next.pop(); id; id = next.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    for (const { link } of linksOn(w, id)) if (known.has(link.to as ShapeId)) next.push(link.to as ShapeId);
  }
  return {
    lost: links.length ? screens.filter((id) => !seen.has(id)) : [], broken: links.filter((l) => l.screen && !good(l.link.to)).map(({ id, screen }) => ({ id, screen })),
    loose: links.filter((l) => !l.screen).map((l) => l.id), ends: links.length ? screens.filter((id) => seen.has(id) && !linksOn(w, id).some((l) => good(l.link.to))) : [], links: links.length,
  };
}

// ------------------------------------------------------------------ playing

/** Where the player stands: the screen it shows, and the ones it came from, each with the link that left it. */
export interface Playing { at: ShapeId; past: { at: ShapeId; link: ProtoLink | null }[] }
/** One step of the player: where it stands next and how the picture gets there, or null when the link leads nowhere now. */
export interface Step { to: Playing; how: ProtoChange; from: From; ms: number }
const OPPOSITE: Record<From, From> = { right: "left", left: "right", top: "bottom", bottom: "top" };
export function follow(w: World, now: Playing, link: ProtoLink): Step | null {
  const how = { how: link.how, from: link.from ?? "right", ms: lengthOf(link) };
  if (link.to === "back") { const back = goBack(w, now); return back && { ...back, ...(link.how === "none" ? { how: "none", ms: 0 } : {}) }; }
  if (link.to === "start") { const s = startOf(w); return s && { to: { at: s.id, past: [] }, ...how }; }
  return screensOf(w).includes(link.to) && link.to !== now.at ? { to: { at: link.to, past: [...now.past.slice(-99), { at: now.at, link }] }, ...how } : null;
}
/** Back to the screen before, the way it came turned round; one that is gone since is passed over. */
export function goBack(w: World, now: Playing): Step | null {
  const past = [...now.past], screens = new Set(screensOf(w));
  for (let p = past.pop(); p; p = past.pop()) if (screens.has(p.at)) return { to: { at: p.at, past }, how: p.link?.how ?? "none", from: OPPOSITE[p.link?.from ?? "right"], ms: p.link ? lengthOf(p.link) : 0 };
  return null;
}
/** The links of a screen a press can land on, the frontmost last, with where they stand on the board; the screen's own is under them all. */
export function spotsOn(l: Layout, screen: ShapeId): { id: ShapeId; link: ProtoLink; box: Rect; whole: boolean }[] {
  return linksOn(l, screen).flatMap(({ id, link }) => { const box = id === screen ? l.bounds(id) : l.visible(id); return box && (link.on === "press" || link.on === "hover") ? [{ id, link, box, whole: id === screen }] : []; });
}

// ------------------------------------------------------------------ the arrows on the board

/** The curve of a link, on the board: out of the side of its shape that faces the frame it leads to, and into the frame's nearest side. */
export function arrow(a: Rect, b: Rect): { d: string; tip: Pt; dir: Pt; start: Pt } {
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w)), gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h)), across = gapX >= gapY;
  const sign = across ? (cb.x >= ca.x ? 1 : -1) : cb.y >= ca.y ? 1 : -1;
  const near = (v: number, lo: number, size: number) => Math.min(lo + size - Math.min(16, size / 2), Math.max(lo + Math.min(16, size / 2), v));
  const start = across ? { x: sign > 0 ? a.x + a.w : a.x, y: ca.y } : { x: ca.x, y: sign > 0 ? a.y + a.h : a.y };
  const tip = across ? { x: sign > 0 ? b.x : b.x + b.w, y: near(ca.y, b.y, b.h) } : { x: near(ca.x, b.x, b.w), y: sign > 0 ? b.y : b.y + b.h };
  const bend = Math.max(24, Math.min(160, (across ? Math.abs(tip.x - start.x) : Math.abs(tip.y - start.y)) * 0.5));
  const dir = across ? { x: sign, y: 0 } : { x: 0, y: sign }, n = (v: number) => Math.round(v * 10) / 10;
  return { d: `M${n(start.x)} ${n(start.y)}C${n(start.x + dir.x * bend)} ${n(start.y + dir.y * bend)} ${n(tip.x - dir.x * bend)} ${n(tip.y - dir.y * bend)} ${n(tip.x)} ${n(tip.y)}`, tip, dir, start };
}

/** "Pressed", "After 1.5 s": what sets a link off, in a word or two. */
export function triggerWords(l: ProtoLink): string {
  return l.on === "press" ? "Pressed" : l.on === "hover" ? "Pointed at" : l.on === "key" ? `Key ${keyName(l.key ?? "")}` : `After ${Math.round(waitOf(l) / 100) / 10} s`;
}
export const keyName = (key: string): string => (key === " " ? "Space" : key.startsWith("Arrow") ? key.slice(5) : key.length === 1 ? key.toUpperCase() : key);
