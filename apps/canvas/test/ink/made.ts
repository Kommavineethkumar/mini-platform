import { strokeOf, type InkPt } from "../../src/ink/ink";
import type { BoxShape, Fill } from "../../src/model";

export const frame = (at: Partial<BoxShape>): BoxShape => ({ kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "none", stroke: "neutral", text: "Frame", ...at });
/** A drawing through these canvas points. */
export function drawingAt(pts: InkPt[], o: { stroke?: Fill; pos?: string; nib?: number; marker?: boolean } = {}): BoxShape {
  const { ink, ...box } = strokeOf(pts, o.nib ?? 4, { marker: o.marker ?? false })!;
  return { kind: "drawing", parent: { id: "root", pos: o.pos ?? "a" }, ...box, rot: 0, fill: "none", stroke: o.stroke ?? "neutral", ink };
}
