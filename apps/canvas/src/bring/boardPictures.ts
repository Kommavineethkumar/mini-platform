// The pictures inside a file that was read, made into the small copies a board keeps (pictures.ts), on this device and one after another. A
// board holds only so many bytes, so past a share of them a picture is an empty box, and the preview says how many.
import { smallPicture } from "@mini/sdk/picture";
import { COLLAB_LIMITS } from "@mini/types";
import type { Doc, Shape, ShapeId } from "../model";
import { amount, type ReadBoard } from "./making";

/** What the shapes of a board may weigh together, with a little left for the first edits. */
export const BOARD_CHARS = Math.floor(COLLAB_LIMITS.roomBytes * 0.85);
export const weightOf = (doc: Doc): number => { let n = 0; for (const [id, s] of doc) n += id.length + JSON.stringify(s).length + 60; return n; };

export async function withPictures(read: ReadBoard, small: typeof smallPicture = smallPicture): Promise<ReadBoard> {
  if (!read.pictures.length) return read;
  const doc = new Map<ShapeId, Shape>(read.doc);
  let room = BOARD_CHARS - weightOf(doc), drawn = 0, empty = 0;
  for (const p of read.pictures) {
    const s = doc.get(p.id);
    if (!s) continue;
    const picture = room > 0 ? await small(p.blob).catch(() => null) : null;
    if (picture && picture.src.length < room) { doc.set(p.id, { ...s, picture } as Shape); room -= picture.src.length + 60; continue; }
    if (p.drawn) { drawn++; doc.delete(p.id); } else { empty++; doc.set(p.id, { ...s, text: "Picture" } as Shape); }
  }
  return {
    ...read, doc, pictures: [],
    notes: [...read.notes, ...(empty ? [`${amount(empty, "picture", "pictures")} could not be kept. An empty box stands in ${empty === 1 ? "its place" : "the place of each"}.`] : []),
      ...(drawn ? [`${amount(drawn, "drawing", "drawings")} by hand could not be kept.`] : [])],
  };
}
