// The keyboard in the menu of the view button: over the tiles in two directions, on into the list under them and back. Pure.

export interface Box { left: number; top: number; width: number }
/** Where an arrow leads from tile `at`: another tile, or out of them ("up" or "down"). */
export function tileStep(boxes: readonly Box[], at: number, key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"): number | "up" | "down" {
  if (key === "ArrowLeft") return at > 0 ? at - 1 : at;
  if (key === "ArrowRight") return at < boxes.length - 1 ? at + 1 : at;
  const from = boxes[at], down = key === "ArrowDown", beyond = boxes.map((b, i) => ({ ...b, i })).filter((b) => (down ? b.top > from.top + 1 : b.top < from.top - 1));
  if (!beyond.length) return down ? "down" : "up";
  const line = down ? Math.min(...beyond.map((b) => b.top)) : Math.max(...beyond.map((b) => b.top)), mid = from.left + from.width / 2, off = (b: Box): number => Math.abs(b.left + b.width / 2 - mid);
  return beyond.filter((b) => Math.abs(b.top - line) <= 1).reduce((a, b) => (off(b) < off(a) ? b : a)).i;
}
