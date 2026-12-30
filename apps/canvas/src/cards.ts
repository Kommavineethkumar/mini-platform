// The cards and cables of a session board (Live board, Labs). A card is a rectangle with one more field, `card`: what an agent said, as the
// board kit (@mini/boardkit) describes it. A cable is a connector with one more field, `cable`: what it stands for. The kit decides how both
// look and where cables run; this file reads the fields, keeps what was worked out, and hands the kit's drawing to the canvas and the export.
import { homeDates } from "@mini/types/region";
import { cardSvg, cardWords, isHex, isMade, KINDS, madeValues, labels, outlines, route, type CardFace, type Label, type Measure as CardMeasure, type Link as KitLink, type Look, type Outline, type Rect as KitRect } from "@mini/boardkit";
import { cableSvg, isCable, outlineSvg, readSvg, type CableKind } from "@mini/boardkit/paint";
import type { ConnectorPath } from "./connector";
import { approxMeasure } from "./graph/measure";
import { attached, isBox, isConnector, MAX_TEXT, type BoxShape, type Connector, type Doc, type Rect, type Shape, type ShapeId } from "./model";
import type { Palette } from "./render";
import { cutText, type TextMeasure } from "./textLayout";
import type { Pt } from "./transform";

const CARD_AS: ReadonlySet<unknown> = new Set(["goal", "decision", "part", "check", "step", "thought"]);
const TEXTS = ["kind", "state", "note", "value", "when", "source", "why", "by", "tag", "answer", "mood", "group", "blocks"] as const;
/** Longer than any card the kit lets an agent send. */
const MAX_CARD = 4000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const isTexts = (v: unknown): boolean => isObj(v) && Object.values(v).every((x) => typeof x === "string");

/** A card as it may be drawn, or undefined. A teammate's app may have written it, so every field that is drawn is checked. */
export function readCard(v: unknown): CardFace | undefined {
  if (!isObj(v) || !CARD_AS.has(v.as) || typeof v.id !== "string" || !v.id || typeof v.title !== "string") return undefined;
  if (!TEXTS.every((k) => v[k] === undefined || typeof v[k] === "string") || (v.n !== undefined && !Number.isFinite(v.n)) || (v.holds !== undefined && !Number.isFinite(v.holds))) return undefined;
  if ((v.facts !== undefined && !isTexts(v.facts)) || (v.edited !== undefined && !isTexts(v.edited)) || (v.object !== undefined && !(isObj(v.object) && typeof v.object.is === "string"))) return undefined;
  if ((v.color !== undefined && !isHex(v.color)) || (v.art !== undefined && !isMade(v.art))) return undefined;
  if (JSON.stringify({ ...v, art: undefined }).length > MAX_CARD) return undefined; // a made object has limits of its own
  return v as unknown as CardFace;
}
const read = new WeakMap<object, CardFace | null>();
/** The card a shape is, or undefined. */
export function cardOf(s: Shape | undefined): CardFace | undefined {
  if (!isBox(s) || s.kind !== "rect" || !isObj(s.card)) return undefined;
  let card = read.get(s.card);
  if (card === undefined) { card = readCard(s.card) ?? null; read.set(s.card, card); }
  return card ?? undefined;
}
/** What a cable stands for, or undefined for a plain connector and for a kind this version does not know. */
export const cableOf = (c: Pick<Connector, "cable">): CableKind | undefined => (isCable(c.cable) ? c.cable : undefined);

// ---------------------------------------------------------------- where cables run

/** The cables of one frame as last run. `key` is all that decides them, so the same key is the same lines. */
export interface CableGroup { key: string; lines: ReadonlyMap<ShapeId, ConnectorPath> }
/** Room round a cable's line for half its width, its arrow and its round ends. */
const CABLE_ROOM = 14;

function pathOf(pts: readonly (readonly [number, number])[], d: string, label?: Label): ConnectorPath {
  const points = pts.map(([x, y]): Pt => ({ x, y })), xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  if (label) { xs.push(label.x, label.x + label.w); ys.push(label.y, label.y + label.h); }
  const x = Math.min(...xs) - CABLE_ROOM, y = Math.min(...ys) - CABLE_ROOM;
  const end = (p: Pt) => ({ p, side: null, dir: null });
  let left = points.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0) / 2, mid = points[0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length >= left) { const t = length ? left / length : 0; mid = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; break; }
    left -= length;
  }
  return { points, from: end(points[0]), to: end(points[points.length - 1]), mid, bounds: { x, y, w: Math.max(...xs) + CABLE_ROOM - x, h: Math.max(...ys) + CABLE_ROOM - y }, d, ...(label ? { label } : {}) };
}

/** Runs the cables `ids` between `cards`, all in one frame. `was` is the last run: with the same cards and cables it is handed back. */
export function runCables(doc: Doc, ids: readonly ShapeId[], cards: ReadonlyMap<ShapeId, Rect>, was?: CableGroup): CableGroup {
  const joined = ids.flatMap((id): { id: ShapeId; link: [ShapeId, ShapeId, CableKind]; words?: string }[] => {
    const c = doc.get(id), kind = isConnector(c) ? cableOf(c) : undefined;
    return isConnector(c) && kind && attached(c.from) && attached(c.to) && cards.has(c.from.shape) && cards.has(c.to.shape) ? [{ id, link: [c.from.shape, c.to.shape, kind], ...(c.text?.trim() ? { words: c.text } : {}) }] : [];
  });
  const key = JSON.stringify([joined, [...cards].map(([id, b]) => [id, b.x, b.y, b.w, b.h])]);
  if (was?.key === key) return was;
  const run = route(joined.map((j) => j.link as readonly string[] as KitLink), cards as ReadonlyMap<string, KitRect>);
  const words = joined.some((j) => j.words) ? labels(run, (i) => joined[i].words, [...cards.values()], approxCardMeasure) : undefined;
  const lines = new Map(run.map((r): [ShapeId, ConnectorPath] => [joined[r.i].id, pathOf(r.pts, r.d, words?.get(r.i))]));
  return { key, lines };
}

/** The named groups among the cards `ids` of one frame, each with the line that goes round it. */
export function ringsOf(doc: Doc, ids: Iterable<ShapeId>, boxOf: (id: ShapeId) => Rect | undefined, lineOf: (id: ShapeId) => ConnectorPath | null | undefined): Outline[] {
  const cards: { group?: string; box: Rect }[] = [], lines: [number, number][][] = [];
  for (const id of ids) {
    const s = doc.get(id);
    if (isConnector(s)) { const line = cableOf(s) && lineOf(id); if (line) lines.push(pairs(line)); continue; }
    const box = isBox(s) && s.card ? boxOf(id) : undefined;
    if (box) cards.push({ group: cardOf(s)?.group, box });
  }
  return cards.some((c) => c.group) ? outlines(cards, lines, approxCardMeasure) : [];
}

// ---------------------------------------------------------------- drawing

/** Below this zoom a card's words are too small to read, so only its paper and its colour are drawn. */
const WORDS_ZOOM = 0.3;
const dayNow = (): number => Math.floor(Date.now() / 864e5) * 864e5;
const lookOf = (pal: Palette): Look => ({ font: pal.font, dark: pal.dark === true, now: dayNow(), lang: homeDates() });

const drawings = new WeakMap<CardFace, { key: string; paint: (g: CanvasRenderingContext2D) => void }>();
/** Draws a card with its corner at the context's origin. False when this browser cannot, and then the plain rectangle is drawn. */
export function drawCard(g: CanvasRenderingContext2D, card: CardFace, size: { w: number; h: number }, pal: Palette, zoom: number): boolean {
  if (typeof Path2D === "undefined" || size.w < 60) return false;
  const words = zoom >= WORDS_ZOOM, look = lookOf(pal), key = [size.w, size.h, words, look.dark, look.font, look.now].join("|");
  let made = drawings.get(card);
  if (made?.key !== key) {
    const measure = (t: string, px: number, weight: number): number => { g.font = `${weight} ${px}px ${pal.font}`; return g.measureText(t).width; };
    const svg = cardSvg(card, size, measure, look).svg;
    made = { key, paint: readSvg(words ? svg : svg.replace(/<text[^>]*>[^<]*<\/text>/g, "")) };
    drawings.set(card, made);
  }
  made.paint(g);
  return true;
}

const cables = new WeakMap<ConnectorPath, { key: string; paint: (g: CanvasRenderingContext2D) => void }>();
const pairs = (line: ConnectorPath): [number, number][] => line.points.map((p) => [p.x, p.y]);
/** `writing`: its words are being changed on the board, so they are not drawn beneath. */
export function drawCable(g: CanvasRenderingContext2D, line: ConnectorPath, kind: CableKind, pal: Palette, zoom: number, writing = false): boolean {
  if (typeof Path2D === "undefined" || line.d === undefined || zoom < 0.1) return false;
  const label = writing || zoom < WORDS_ZOOM ? undefined : line.label, key = label ? `${kind}|${pal.dark === true}|${pal.font}` : kind;
  let made = cables.get(line);
  if (made?.key !== key) { made = { key, paint: readSvg(cableSvg(line.d, pairs(line), kind, label, lookOf(pal))) }; cables.set(line, made); }
  made.paint(g);
  return true;
}
const rings = new WeakMap<Outline, { key: string; paint: (g: CanvasRenderingContext2D) => void }>();
export function drawRing(g: CanvasRenderingContext2D, ring: Outline, pal: Palette): void {
  if (typeof Path2D === "undefined") return;
  const key = `${pal.dark === true}|${pal.font}`;
  let made = rings.get(ring);
  if (made?.key !== key) { made = { key, paint: readSvg(outlineSvg(ring, lookOf(pal))) }; rings.set(ring, made); }
  made.paint(g);
}

/** The card as markup for an exported picture. It is the kit's own text, in which everything written by someone is escaped. */
export function cardMarkup(card: CardFace, size: { w: number; h: number }, cx: { palette: Palette; text: TextMeasure; uid: (prefix: string) => string }): string {
  const cuts: string[] = [];
  const { svg } = cardSvg(card, size, (t, px, weight) => cx.text.width(t, px) * (weight >= 600 ? 1.06 : 1), lookOf(cx.palette), (x, y, w, h, r) => {
    const id = cx.uid("card");
    cuts.push(`<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath>`);
    return `clip-path="url(#${id})"`;
  });
  return [...cuts, svg].join("\n");
}
export const cableMarkup = (line: ConnectorPath, kind: CableKind, pal: Palette): string => cableSvg(line.d ?? "", pairs(line), kind, line.label, lookOf(pal));
export const ringMarkup = (ring: Outline, pal: Palette): string => outlineSvg(ring, lookOf(pal));

// ---------------------------------------------------------------- a person's change to a card

/** What a person can change on a card. `object` is the values its picture shows, such as how many connections. */
export const CARD_FIELDS = ["title", "value", "note", "when", "facts", "object"] as const;
export type CardField = (typeof CARD_FIELDS)[number];
/** The fields a person changed. `facts` and `object` hold only the names whose value changed; an empty fact is taken off. */
export type CardChange = Partial<Pick<CardFace, Exclude<CardField, "object">>> & { object?: Record<string, unknown> };
/** A field in words, one line for each of several values: how an edit is told to an agent. */
export function fieldWords(card: CardFace, field: CardField): string {
  const v = card[field];
  if (v === undefined || typeof v === "string") return v ?? "";
  return Object.entries(v).filter(([k]) => k !== "is").map(([k, x]) => `${k}: ${typeof x === "string" ? x : JSON.stringify(x)}`).join("\n");
}
/** An estimate for where there is no canvas to measure on. */
export const approxCardMeasure: CardMeasure = (text, size, weight) => (approxMeasure(text) * size * (weight >= 600 ? 1.06 : 1)) / 16;

const cardMeasures = new Map<string, CardMeasure>();
/** The width of a card's words in `font`, as the board draws them; estimated where there is no canvas. */
export function cardMeasureFor(font: string): CardMeasure {
  let m = cardMeasures.get(font);
  if (!m) {
    const g = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    m = g ? (text, size, weight) => { g.font = `${weight} ${size}px ${font}`; return g.measureText(text).width; } : approxCardMeasure;
    cardMeasures.set(font, m);
  }
  return m;
}

/**
 * What a person's change to a card writes: the card with what each field said before (`edited`, so whoever reads the board knows what
 * changed), the same words in plain lines, and the height they need. An empty field is taken off the card.
 */
export function editCard(s: BoxShape, change: CardChange, measure: CardMeasure = approxCardMeasure): Partial<BoxShape> {
  const was = cardOf(s);
  if (!was) return {};
  const card: CardFace = { ...was }, edited: Record<string, string> = { ...was.edited };
  for (const f of CARD_FIELDS) {
    if (!(f in change)) continue;
    // Facts and the picture's numbers are laid over the card's own by name, so one that was not touched keeps what it says now.
    const over = (v: object | undefined) => Object.fromEntries(Object.entries({ ...v, ...(change[f] as object | undefined) }).filter(([, x]) => x !== ""));
    const value = f === "facts" || f === "object" ? over(card[f]) : change[f];
    const next = { ...card, [f]: value }, before = fieldWords(was, f), after = fieldWords(next, f);
    if (before === after || (f === "title" && !after.trim())) continue;
    if (after) Object.assign(card, { [f]: value }); else delete card[f];
    edited[f] ??= before;
    if (edited[f] === after) delete edited[f]; // put back as it was
  }
  if (Object.keys(edited).length) card.edited = edited; else delete card.edited;
  // A step's plain lines hold more than its card does (liveboard.ts), so only its words are changed there.
  const text = cutText(card.as === "step" && s.text?.startsWith(was.title) ? card.title + s.text.slice(was.title.length) : cardWords(card), MAX_TEXT);
  return { card, text, h: Math.max(card.as === "goal" || card.as === "step" ? s.h : 0, cardSvg(card, { w: s.w }, measure, { font: "" }).h) };
}

/** How a card is called where it cannot be seen: "Limit card", "Check", "Step 3". */
export function cardName(card: CardFace): string {
  if (card.as === "step") return card.n ? `Step ${card.n}` : "Step";
  if (card.as === "part") { const tag = card.tag || (Object.hasOwn(KINDS, card.kind ?? "") ? KINDS[card.kind as string].tag : ""); return tag ? `${tag} card` : "Card"; }
  return { goal: "Goal", decision: "Decision", check: "Check", thought: "Thought" }[card.as];
}

/** The number a person can slide on a card: how many plugs are in use, where a dial's limit, goal or needle is, or what a made object shows. */
export interface Slide { key: "count" | "limit" | "target" | "value"; now: number; min: number; max: number; step: number }
export function slideOf(card: CardFace): Slide | undefined {
  const o = card.object, number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
  if (o?.is === "ports" && number(o.count)) return { key: "count", now: Math.min(20, o.count), min: 0, max: 20, step: 1 };
  if (o && card.art?.name === o.is && number(o.value)) { const most = Number(madeValues(card.art).value?.type.split("-")[1] ?? 0); return most ? { key: "value", now: Math.min(most, o.value), min: 0, max: most, step: 1 } : undefined; }
  if (o?.is !== "dial") return undefined;
  const key = number(o.limit) ? "limit" : number(o.target) ? "target" : "value", now = o[key];
  if (!number(now)) return undefined;
  const max = Math.max(now, number(o.max) && o.max > 0 ? o.max : 100);
  return { key, now, min: 0, max, step: max > 10 ? 1 : 0.1 };
}
/** The change that sliding to `n` makes: the picture's number, and the same number where the card's value says it. */
export function slideTo(card: CardFace, n: number): CardChange {
  const slide = slideOf(card);
  if (!slide || !card.object) return {};
  // "1500" or "1,500", whichever the card says, and said the same way after.
  const grouped = (v: number): string => String(v).replace(/^\d+/, (d) => d.replace(/\B(?=(\d{3})+$)/g, ","));
  const forms = [String, grouped].map((say): [RegExp, string] => [new RegExp(`(?<![\\d.,])${say(slide.now).replace(".", "\\.")}(?![\\d]|[.,]\\d)`), say(n)]);
  const [said, next] = forms.find(([r]) => r.test(card.value ?? "")) ?? forms[0], value = card.value?.replace(said, next);
  return { object: { [slide.key]: n }, ...(value !== undefined && value !== card.value ? { value } : {}) };
}
