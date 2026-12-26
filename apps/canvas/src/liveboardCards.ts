// The live board's whole picture (docs/superpowers/specs, "Session boards"): the goal, the direction, the parts with their cables, the
// checks, the steps and the thoughts, from the description an agent sent. Here is what goes where. liveboard.ts keeps the books and
// writes the change; the board kit decides how a card looks, which cell a part stands in and how a cable runs.
import { boxes, CARD_WIDTH, cardSvg, checkMades, dress, isHex, isId, MADE, MAX, place, route, type BoardDoc, type CardFace, type Cell, type Check, type Link, type Measure, type Part } from "@mini/boardkit";
import { readCard } from "./cards";
import type { Rect } from "./model";

/** What an agent described beside the title and the steps, which the doc already has. */
export type LivePicture = Omit<BoardDoc, "title" | "steps">;
type Mark = "made" | "edited";
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Why a value is not a picture the board can draw, or null when it is. The agent's own app checks it more closely, and in words for an agent. */
export function validPicture(v: unknown): string | null {
  if (!isObj(v) || typeof v.goal !== "string" || !isObj(v.picture)) return "the picture has no goal or no parts";
  const { picture } = v, checks = v.checks === undefined ? {} : v.checks;
  if (!isObj(checks)) return "the checks are not usable";
  if (v.decision !== undefined && !(isObj(v.decision) && readCard({ ...v.decision, as: "decision", id: "decision" }))) return "the decision is not a card";
  const ids = new Set<unknown>();
  for (const [name, as, list, most] of [["parts", "part", picture.parts, MAX.parts], ["checks", "check", checks.items ?? [], MAX.checks], ["thoughts", "thought", v.thinking ?? [], MAX.thinking]] as const) {
    if (!Array.isArray(list)) return `the ${name} are not a list`;
    if (list.length > most) return `there are too many ${name}`;
    for (const c of list) {
      if (!isObj(c) || !isId(c.id)) return `one of the ${name} has no usable id`;
      if (ids.has(c.id)) return `two cards share an id: ${c.id}`;
      ids.add(c.id);
      if (!readCard({ ...c, as })) return `${c.id} is not a card`;
    }
  }
  const links = picture.links ?? [];
  if (!Array.isArray(links) || links.length > MAX.links || !links.every((l) => Array.isArray(l) && l.length >= 2 && isId(l[0]) && isId(l[1]) && (l[2] === undefined || typeof l[2] === "string") && (l[3] === undefined || (typeof l[3] === "string" && l[3].length <= MAX.link)))) return "a link is not usable";
  if (v.objects !== undefined && checkMades(v.objects, MADE.board).length) return "a made object is not usable";
  const kit = v.kit;
  if (kit !== undefined && !(isObj(kit) && [kit.colors, kit.words].every((x) => x === undefined || isObj(x)) && Object.values(kit.colors ?? {}).every(isHex) && Object.values(kit.words ?? {}).every((w) => typeof w === "string" && w.length <= MAX.tag))) return "the kit is not usable";
  for (const t of [picture.title, checks.title]) if (t !== undefined && typeof t !== "string") return "a heading is not text";
  return null;
}

/** One thing to draw: a card, or a heading over a group of them. The key is its name in the books. */
export interface Placed extends Rect { key: string; card?: CardFace; heading?: string }
export interface CardLayout { w: number; h: number; items: Placed[]; cells: Record<string, Cell>; links: Link[]; /** The cables from a check to the step that waits for it, by their names in the books. */ stops: { from: string; to: string }[] }
export interface CardInput {
  picture: LivePicture;
  /** The steps and the extra thoughts as cards, each with its name in the books. */
  steps: { key: string; card: CardFace }[];
  thoughts: { key: string; card: CardFace }[];
  mood: CardFace["mood"];
  /** Where the parts stood before, so that they stay there. */
  cells?: Readonly<Record<string, Cell>>;
  measure: Measure;
}

const PAD = 28, HEAD = 22, HEAD_GAP = 12, SECTION = 34, SIDE_GAP = 44, SIDE_W = 250, STEP_W = 236, STEP_GAP = 46, NOTE_W = 272, NOTE_GAP = 20, LEAST_W = 904, NAME_ROOM = 14;
export const cardKey = (id: string): string => `k:${id}`;
export const cableKey = (from: string, to: string): string => `k:${from}>${to}`;

export function layCards({ picture: p, steps, thoughts, mood, cells: before, measure }: CardInput): CardLayout {
  /** With what it needs to be drawn on its own: a made object, a kit's colour. */
  const worn = (card: CardFace): CardFace => dress(card, p);
  const items: Placed[] = [], tall = (card: CardFace, w: number): number => cardSvg(card, { w }, measure, { font: "" }).h;
  const put = (key: string, card: CardFace, x: number, y: number, w: number, h = tall(card, w)): number => { items.push({ key, card, x: Math.round(x), y: Math.round(y), w, h: Math.round(h) }); return y + h; };
  const heading = (key: string, text: string, x: number, y: number, w: number): number => { items.push({ key: `h:${key}`, heading: text, x, y: Math.round(y), w, h: HEAD }); return y + HEAD + HEAD_GAP; };

  const parts = p.picture.parts, names = new Set(parts.map((x) => x.id)), links = (p.picture.links ?? []).filter((l) => names.has(l[0]) && names.has(l[1]) && l[0] !== l[1]);
  const face = new Map(parts.map((x) => [x.id, worn({ ...x, as: "part" })])), height = (x: Part): number => tall(face.get(x.id) as CardFace, CARD_WIDTH);
  const cells = place(parts, links, before ? new Map(Object.entries(before)) : undefined), at = boxes(parts, cells, height, undefined, links, measure);
  const wide = Math.max(LEAST_W, ...[...at.values()].map((b) => b.x + b.w)), right = PAD + wide + SIDE_GAP, w = right + SIDE_W + PAD, checks = p.checks?.items ?? [];

  const numbers = new Map(steps.map((s) => [s.card.id, s.card.n])), holds = (id: string | undefined): { holds?: number } => { const n = id === undefined ? undefined : numbers.get(id); return n ? { holds: n } : {}; };

  const goal: CardFace = { as: "goal", id: "goal", title: p.goal, mood }, decision: CardFace | undefined = p.decision && worn({ ...p.decision, as: "decision", id: "decision" });
  const goalH = tall(goal, wide);
  put(cardKey("goal"), goal, PAD, PAD, wide, goalH);
  let y = PAD + goalH + 12; // the lit sign has a rim below it
  if (decision) y = Math.max(y, put(cardKey("decision"), decision, right, PAD, SIDE_W));

  // The name of a group stands above its cards, so the picture starts a little lower.
  const top = y + SECTION, picTop = heading("picture", p.picture.title || "The picture", PAD, top, wide) + (parts.some((x) => x.group) ? NAME_ROOM : 0);
  let low = picTop;
  for (const x of parts) { const b = at.get(x.id); if (b) low = Math.max(low, put(cardKey(x.id), face.get(x.id) as CardFace, PAD + b.x, picTop + b.y, b.w, b.h)); }
  if (checks.length) {
    let cy = heading("checks", p.checks?.title || "Checks", right, top, SIDE_W);
    for (const c of checks) cy = put(cardKey(c.id), worn({ ...c, as: "check", ...holds(c.blocks) }), right, cy, SIDE_W) + 16;
    low = Math.max(low, cy - 16);
  }
  /** Cards side by side, as many to a row as fit, each row as tall as its tallest. */
  const rows = (list: { key: string; card: CardFace }[], each: number, gap: number, from: number): number => {
    const per = Math.max(1, Math.floor((w - 2 * PAD + gap) / (each + gap)));
    let ry = from;
    for (let i = 0; i < list.length; i += per) {
      const row = list.slice(i, i + per), h = Math.max(...row.map((c) => tall(c.card, each)));
      row.forEach((c, n) => { put(c.key, c.card, PAD + n * (each + gap), ry, each, h); });
      ry += h + 34;
    }
    return ry - 34;
  };
  if (steps.length) low = rows(steps, STEP_W, STEP_GAP, heading("steps", "Steps", PAD, low + SECTION, wide));
  const all = [...(p.thinking ?? []).map((t) => ({ key: cardKey(t.id), card: { ...t, as: "thought" } as CardFace })), ...thoughts];
  if (all.length) low = rows(all, NOTE_W, NOTE_GAP, heading("thinking", "What it is thinking", PAD, low + SECTION, wide) + 6);
  return { w, h: Math.round(low + PAD), items, cells: Object.fromEntries(cells), links, stops: stopsOf(checks, steps, links, items, w) };
}

/** Whether a line comes within `by` of a box. */
const meets = (pts: readonly (readonly [number, number])[], b: Rect, by: number): boolean => pts.some((q, i) => {
  if (!i) return false;
  const p = pts[i - 1], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 6));
  return Array.from({ length: n + 1 }, (_, k) => k / n).some((t) => { const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t; return x > b.x - by && x < b.x + b.w + by && y > b.y - by && y < b.y + b.h + by; });
});
/**
 * A cable from a check to the step that waits for it, where one runs there without crossing another cable or passing over a card or a
 * heading, stays clear of the frame's edge and turns at most three times. Elsewhere the words on the check say it alone. A check that has passed holds nothing up.
 */
function stopsOf(checks: readonly Check[], steps: CardInput["steps"], links: readonly Link[], items: readonly Placed[], w: number): CardLayout["stops"] {
  const wanted = checks.flatMap((c) => { const s = c.state === "pass" ? undefined : steps.find((x) => x.card.id === c.blocks); return s ? [{ from: cardKey(c.id), to: s.key }] : []; });
  if (!wanted.length || links.length > MANY) return [];
  const at = new Map(items.flatMap((i) => (i.card ? [[i.key, i] as const] : []))), rest = [...links.map((l): Link => [cardKey(l[0]), cardKey(l[1]), l[2]]), ...steps.slice(1).map((s, i): Link => [steps[i].key, s.key, "step" as Link[2]])];
  const clear = (stops: CardLayout["stops"]): CardLayout["stops"] => {
    if (!stops.length) return stops;
    const ways = new Map(route([...rest, ...stops.map((s): Link => [s.from, s.to, "stop"])], at).map((c) => [c.i, c.pts]));
    return stops.filter((stop, k) => {
      const pts = ways.get(rest.length + k);
      if (!pts || pts.length > 5 || pts.some(([x]) => x < 14 || x > w - 14) || items.some((i) => i.key !== stop.from && i.key !== stop.to && meets(pts, i, i.heading ? 0 : 3))) return false;
      return ![...ways.values()].some((o) => o !== pts && o.slice(1).some((q, i) => pts.slice(1).some((b, n) => crossing(o[i], q, pts[n], b))));
    });
  };
  // Without the ones that found no way the others may run differently, so they are tried once more.
  const some = clear(wanted);
  return some.length === wanted.length ? some : clear(some);
}
/** On a board with more cables than this another long one only adds to the tangle, and trying it takes too long. */
const MANY = 14;
type P = readonly [number, number];
const turn = (p: P, q: P, r: P): number => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
const crossing = (a: P, b: P, c: P, d: P): boolean => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;

/** A card without what changes on its own: who made it and what a person did to it. */
export const bare = (card: CardFace): Omit<CardFace, Mark> => { const { made: _made, edited: _edited, ...rest } = card; return rest; };
/** The same text for the same value, whatever order its fields are in. */
export function steady(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(steady).join()}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${steady(v[k])}`).join()}}`;
  return JSON.stringify(v) ?? "null";
}
