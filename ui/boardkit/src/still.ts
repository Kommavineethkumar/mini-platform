// A board, or one object, as a still SVG picture that is shown as an image, so that nothing in a kit or a board can reach the page: the kit
// maker's preview in Builder, and the picture of the work on a task's canvas in the Agent. A live board is painted by paint.ts.
import type { CardFace, Cut, Measure } from "./card";
import { cardSvg } from "./card";
import { type BoardKit, dress } from "./kit";
import { labels } from "./labels";
import { outlines } from "./outlines";
import { cableSvg, isCable, outlineSvg } from "./paint";
import { boxes, CARD_WIDTH, place } from "./place";
import { route } from "./route";
import type { BoardDoc, Link, Rect } from "./types";

const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif", PAD = 24, GAP = 36, SIDE_W = 250;
let pen: CanvasRenderingContext2D | null | undefined;
/** How wide words are. Without a canvas (a test) a middling width per letter does. */
export const measure: Measure = (text, size, weight) => {
  pen ??= typeof document === "undefined" ? null : document.createElement("canvas").getContext?.("2d") ?? null;
  if (!pen) return text.length * size * 0.55;
  pen.font = `${weight} ${size}px ${FONT}`;
  return pen.measureText(text).width;
};

/** `spots`: where each part stands, for what lies over the picture (a press on a part). */
export interface Picture { w: number; h: number; svg: string; spots?: Map<string, Rect> }
/** A whole board as one still picture. `goal: false` leaves out the lit sign, where the goal is said beside the picture. */
export function kitPicture(board: Omit<BoardDoc, "title">, kit: Pick<BoardKit, "colors" | "words" | "objects">, { dark = false, goal = true }: { dark?: boolean; goal?: boolean } = {}): Picture {
  const look = { font: FONT, dark }, defs: string[] = [], out: string[] = [];
  const cut: Cut = (x, y, w, h, r) => { defs.push(`<clipPath id="c${defs.length}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath>`); return `clip-path="url(#c${defs.length - 1})"`; };
  const from = { objects: [...(board.objects ?? []), ...(kit.objects ?? [])], kit };
  const face = (c: object): CardFace => dress(c as CardFace, from), tall = (c: CardFace, w: number): number => cardSvg(c, { w }, measure, look).h;
  const put = (c: CardFace, x: number, y: number, w: number, h = tall(c, w)): number => { out.push(`<g transform="translate(${x} ${y})">${cardSvg(c, { w, h }, measure, look, cut).svg}</g>`); return y + h; };

  const parts = board.picture.parts, ids = new Set(parts.map((p) => p.id)), links = (board.picture.links ?? []).filter((l): l is Link => ids.has(l[0]) && ids.has(l[1]) && l[0] !== l[1]);
  const faces = new Map(parts.map((p) => [p.id, face({ ...p, as: "part" })]));
  const spots = boxes(parts, place(parts, links), (p) => tall(faces.get(p.id) as CardFace, CARD_WIDTH), undefined, links, measure);
  const wide = Math.max(goal ? 560 : CARD_WIDTH, ...[...spots.values()].map((b) => b.x + b.w)), checks = board.checks?.items ?? [], side = checks.length > 0 || !!board.decision;
  let low = goal ? put(face({ as: "goal", id: "goal", title: board.goal, mood: "work" }), PAD, PAD, wide) + GAP : PAD;
  const at = new Map([...spots].map(([id, b]): [string, Rect] => [id, { ...b, x: b.x + PAD, y: b.y + low }]));

  const ways = route(links, at), words = labels(ways, (i) => links[i][3] || undefined, [...at.values()], measure);
  for (const o of outlines(parts.map((p) => ({ group: p.group, box: at.get(p.id) as Rect })), ways.map((c) => c.pts), measure)) out.push(outlineSvg(o, look));
  for (const c of ways) { const kind = links[c.i][2] ?? "flow"; out.push(cableSvg(c.d, c.pts, isCable(kind) ? kind : "flow", words.get(c.i), look)); }
  for (const p of parts) { const b = at.get(p.id) as Rect; low = Math.max(low, put(faces.get(p.id) as CardFace, b.x, b.y, b.w, b.h)); }
  if (side) {
    let y = PAD;
    if (board.decision) y = put(face({ ...board.decision, as: "decision", id: "decision" }), PAD + wide + GAP, y, SIDE_W) + 18;
    for (const c of checks) y = put(face({ ...c, as: "check" }), PAD + wide + GAP, y, SIDE_W) + 14;
    low = Math.max(low, y);
  }
  const w = Math.ceil(PAD * 2 + wide + (side ? GAP + SIDE_W : 0)), h = Math.ceil(low + PAD);
  return { w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${defs.join("")}</defs>${out.join("")}</svg>`, spots: at };
}
/** One object on its own, as it stands on a card. */
export function objectPicture(object: { is: string }, kit: Pick<BoardKit, "colors" | "words" | "objects">): Picture {
  const card = dress({ as: "check", id: "o", title: "", object } as unknown as CardFace, { objects: kit.objects ?? [], kit });
  const clips: string[] = [];
  const { svg } = cardSvg(card, { w: 340, h: 104 }, measure, { font: FONT }, (x, y, cw, ch, r) => { clips.push(`<clipPath id="c${clips.length}"><rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="${r}"/></clipPath>`); return `clip-path="url(#c${clips.length - 1})"`; });
  return { w: 88, h: 92, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="88" height="92" viewBox="6 6 88 92"><defs>${clips.join("")}</defs>${svg}</svg>` };
}
export const asImage = (p: Picture): string => `data:image/svg+xml,${encodeURIComponent(p.svg)}`;
