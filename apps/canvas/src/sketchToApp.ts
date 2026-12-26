// Make an app from a sketch (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "Make an app from a sketch"). The reverse of A
// sketch of the screen: a person draws a screen on a board, as a frame holding only texts and boxes, and "Make an app from this"
// sends Builder the parts in the order they sit on the board, as Builder's own sketch would (`screen`, words only), beside the
// prompt. A text reads as a heading, a box in the accent fill as a button, any other box as a field (`kindOfShape`), so a frame
// Builder drew there earlier ("Screen") goes back the same way, and so does one a person drew from scratch.
//
// Only a frame that reads as a screen is sent as one: the selection is exactly one frame, every shape directly inside it reads as
// a part, and at least one part has words. A frame holding a sticky, a line, an image or another frame is a board of ideas, and
// goes as it always did (the words in reading order). A part Update dimmed as "Not in the app now" is left out: the app left it.
//
// Pure: nothing here touches the host. App.tsx reads the board and sends.
import type { WorkScreen } from "@mini/sdk";
import { cut, line, readingOrder, type OutlineSource } from "./handoff";
import { isBox, type ShapeId } from "./model";
import { kindOfShape } from "./screenSketch";

/** What a sketch carries at most: the same as Builder's sketch of the screen (`WORK_SCREEN_LIMITS`). */
export const SKETCH_SEND_LIMITS = { parts: 40, words: 60 } as const;

/**
 * The selection as a sketch of a screen, in page order (rows top to bottom, within a row left to right, as `selectionOutline`
 * reads), or null when it is not one: anything but exactly one frame, a frame with nothing in it, a shape inside that is not a
 * text or a box, or no part with words. Empty words are left out; at most 40 parts, each cut to 60 characters.
 */
export function selectionScreen(src: OutlineSource, selection: readonly ShapeId[]): WorkScreen | null {
  if (selection.length !== 1) return null;
  const [frame] = selection;
  const f = frame === undefined ? undefined : src.doc.get(frame);
  if (frame === undefined || !isBox(f) || f.kind !== "frame") return null;
  const inside = src.tree.children.get(frame) ?? [];
  if (!inside.length) return null;
  const parts: { k: WorkScreen[number]["k"]; t: string; x: number; y: number }[] = [];
  for (const id of inside) {
    const s = src.doc.get(id);
    const k = isBox(s) ? kindOfShape(s) : null;
    if (!isBox(s) || !k) return null;
    if (s.notInApp) continue;
    const t = cut(line(typeof s.text === "string" ? s.text : ""), SKETCH_SEND_LIMITS.words);
    const b = src.bounds(id);
    if (t && b) parts.push({ k, t, x: b.x, y: b.y });
  }
  if (!parts.length) return null;
  parts.sort(readingOrder);
  return parts.slice(0, SKETCH_SEND_LIMITS.parts).map(({ k, t }) => ({ k, t }));
}
