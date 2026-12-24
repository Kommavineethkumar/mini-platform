// A scene's drawing as a picture: a close-up from its numbers, a flowchart or mind map from its Mermaid text, or a few lines of the real
// thing. Drawn by Mini, so an agent sends words and numbers only. The result is an SVG shown as an image, where nothing in it can run.
import { drawCloseup, drawCode, readCloseup, type Measure, type Scene } from "@mini/boardkit";
import { canvasTextMeasure } from "./exportImage";
import { exportSvg } from "./exportSvg";
import { placeMermaid, readMermaid } from "./mermaidBoard";
import { buildTree, type Shape, type ShapeId } from "./model";
import type { Palette } from "./render";

export interface Picture { key: "closeup" | "diagram" | "code"; src: string; w: number; h: number; /** In words, for a screen reader. */ words: string }
export interface PictureLook { palette: Palette; dark: boolean; measure: Measure; /** Nothing moves in it: the article, and reduced motion. */ still: boolean; lang?: string }

const url = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Mermaid text drawn as Canvas draws it on a board, on a board of its own. Null when it is not a diagram Canvas can draw. */
export function drawMermaid(text: string, look: Pick<PictureLook, "palette">): { svg: string; w: number; h: number; words: string } | null {
  const read = readMermaid(text);
  if (!read.ok) return null;
  const doc = new Map<ShapeId, Shape>(), measure = canvasTextMeasure(look.palette.font);
  let n = 0;
  const put = placeMermaid(read, { doc, tree: buildTree(doc), parent: "root", anchor: { x: 0, y: 0 }, align: "top-left", nextId: () => `film:${++n}` as ShapeId });
  if (!put.ok) return null;
  for (const op of put.ops) if (op.op === "create") doc.set(op.id, op.shape);
  const svg = exportSvg(doc, { kind: "board" }, { palette: look.palette, text: measure, pad: 24 });
  const size = svg && /width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  if (!svg || !size) return null;
  const labels = read.kind === "flowchart" ? read.graph.nodes.map((x) => x.label) : [read.tree.label, ...read.tree.children.map((c) => c.label)];
  return { svg, w: Number(size[1]), h: Number(size[2]), words: `A diagram: ${labels.filter(Boolean).slice(0, 12).join(", ")}.` };
}

/** Every drawing a scene has, the first being the one to show while watching. */
export function pictures(s: Pick<Scene, "closeup" | "diagram" | "code">, look: PictureLook): Picture[] {
  const out: Picture[] = [], card = { font: look.palette.font, dark: look.dark, still: look.still, ...(look.lang ? { lang: look.lang } : {}) };
  const add = (key: Picture["key"], d: { svg: string; w: number; h: number; words: string } | null): void => { if (d) out.push({ key, src: url(d.svg), w: d.w, h: d.h, words: d.words }); };
  // Read again here: on a shared board anyone may have written it, and only what was read keeps to the limits.
  const closeup = s.closeup ? readCloseup(s.closeup) : "";
  if (typeof closeup !== "string") add("closeup", drawCloseup(closeup, card, look.measure));
  if (s.diagram) add("diagram", drawMermaid(s.diagram, look));
  if (s.code) add("code", drawCode(s.code, card, look.measure));
  return out;
}
