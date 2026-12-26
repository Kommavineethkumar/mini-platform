// Quick look and details (Labs): where a picture is drawn when it is looked at closely. Pure.

export interface Box { w: number; h: number }
/** `scale` 0 is the whole picture. `x` and `y` say which point of it, 0 to 1 each way, is in the middle. */
export interface View { scale: number; x: number; y: number }
export const WHOLE: View = { scale: 0, x: 0.5, y: 0.5 };
export const MOST = 8;

/** The scale at which all of it is in sight. A small picture is never blown up. */
export const fitScale = (pic: Box, box: Box): number => pic.w && pic.h && box.w && box.h ? Math.min(box.w / pic.w, box.h / pic.h, 1) : 0;
const middle = (at: number, full: number, box: number) => full <= box ? 0.5 : Math.min(1 - box / 2 / full, Math.max(box / 2 / full, at));
export const scaleOf = (view: View, fit: number): number => view.scale || fit;
/** Kept so that no edge of the picture comes inside the box while it is larger than it. */
export const kept = (view: View, pic: Box, box: Box): View => {
  const s = scaleOf(view, fitScale(pic, box));
  return { ...view, x: middle(view.x, pic.w * s, box.w), y: middle(view.y, pic.h * s, box.h) };
};
export const placed = (view: View, pic: Box, box: Box): { left: number; top: number; w: number; h: number } => {
  const now = kept(view, pic, box), s = scaleOf(view, fitScale(pic, box)), w = pic.w * s, h = pic.h * s;
  return { left: box.w / 2 - now.x * w, top: box.h / 2 - now.y * h, w, h };
};
/** Larger or smaller by `by`, with the point under `at` (pixels in the box) staying where it is. Back at the whole picture it is whole again. */
export function zoomed(view: View, by: number, pic: Box, box: Box, at: { x: number; y: number } = { x: box.w / 2, y: box.h / 2 }): View {
  const fit = fitScale(pic, box);
  if (!fit) return view;
  const was = scaleOf(view, fit), next = Math.min(MOST, Math.max(fit, was * by));
  if (next <= fit * 1.001) return WHOLE;
  const now = placed(view, pic, box), px = (at.x - now.left) / now.w, py = (at.y - now.top) / now.h;
  return kept({ scale: next, x: px + (box.w / 2 - at.x) / (pic.w * next), y: py + (box.h / 2 - at.y) / (pic.h * next) }, pic, box);
}
export const moved = (view: View, dx: number, dy: number, pic: Box, box: Box): View => {
  const s = scaleOf(view, fitScale(pic, box)), now = kept(view, pic, box);
  return s ? kept({ ...now, x: now.x - dx / (pic.w * s), y: now.y - dy / (pic.h * s) }, pic, box) : view;
};
/** What one press goes to: dot for dot, or twice as large where that is no closer. */
export const closer = (fit: number): number => fit < 0.8 ? 1 : Math.min(MOST, Math.max(2, fit * 2));
