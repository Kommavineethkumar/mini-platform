// The kit maker's preview: a scene, or a sample board, drawn with the board kit in the kit's own colors, words and objects. The drawing
// itself is in the board kit (still.ts), since the Agent shows its pictures of the work with it too.
import { MAX, type BoardDoc, type MadeObject } from "@mini/boardkit";
export { asImage, kitPicture, measure, objectPicture, type Picture } from "@mini/boardkit/still";

/** Works for any kind of work, so it shows every color a kit has without telling one story. */
export const SAMPLE: Omit<BoardDoc, "title"> = {
  goal: "How a board looks with this kit",
  decision: { title: "What was chosen", note: "And why", object: { is: "signpost" } },
  picture: {
    parts: [
      { id: "store", kind: "store", title: "Where things are kept", object: { is: "store" } },
      { id: "limit", kind: "limit", title: "A number that must hold", value: "At most 8", object: { is: "ports", count: 8 } },
      { id: "change", kind: "change", title: "One thing becomes another", object: { is: "machine" } },
      { id: "part", kind: "part", title: "A working part", object: { is: "boxes" } },
      { id: "outside", kind: "outside", title: "Not changed by this", object: { is: "people" } },
      { id: "problem", kind: "problem", title: "A risk", object: { is: "bug" } },
      { id: "suggestion", kind: "suggestion", title: "Offered by someone", by: "A teammate", object: { is: "sign", text: "idea" } },
    ],
    links: [["store", "limit"], ["limit", "change"], ["change", "part"], ["outside", "store", "side"], ["problem", "part", "stop"], ["suggestion", "change", "suggest"]],
  },
};
/** A board with one card for each of the kit's own objects, at most as many as a board holds. */
export const objectsBoard = (objects: readonly MadeObject[]): Omit<BoardDoc, "title"> => ({
  goal: "Your objects", picture: { parts: objects.slice(-MAX.parts).map((o) => ({ id: o.name, kind: "part", title: o.name[0].toUpperCase() + o.name.slice(1), note: o.for, object: { is: o.name } })) },
});
