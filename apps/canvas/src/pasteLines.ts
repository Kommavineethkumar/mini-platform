// Several lines pasted while typing in a sticky note. The text goes into the note as pasted; a quiet notice offers to make a
// note of each line instead (listNotes.ts lays them out). The note being typed in becomes the first of them when it held
// nothing else, so what is joined to it stays joined; otherwise it keeps its other words and the notes go beside it. Pure.
import { isBox, MAX_TEXT, type Doc, type DocOp, type ParentId, type Rect, type ShapeId } from "./model";
import { LIST_GAP, listNotesOps, readList, type ListRead } from "./listNotes";
import type { Layout } from "./spatial";
import { isChecklist } from "./checklist";
import { boxBounds, localMatrix } from "./transform";

/** Line ends as a text box keeps them. */
export const asTyped = (text: string): string => text.replace(/\r\n?/g, "\n");

/** The notes the pasted text would make, or null when it is one line, or would lose words on the way. */
export function linesPasted(text: string): ListRead | null {
  const lines = asTyped(text).split("\n");
  if (lines.length < 2 || lines.some((l) => l.length > MAX_TEXT)) return null;
  const read = readList(text);
  return read && read.notes > 1 && !read.left ? read : null;
}

/** The offer, in words: what was pasted, and the button. */
export function pasteOffer(text: string): { words: string; make: string } | null {
  const read = linesPasted(text);
  return read && { words: isChecklist(text) ? `Pasted as one checklist.` : `Pasted ${read.notes} lines.`, make: `Make ${read.notes} notes` };
}

/** What a note says with the pasted text taken out again; null when it no longer holds it as pasted. */
export function withoutPaste(words: string, pasted: string): string | null {
  const at = words.lastIndexOf(asTyped(pasted));
  return at < 0 ? null : (words.slice(0, at) + words.slice(at + asTyped(pasted).length)).trim();
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Turns the pasted lines in note `id` into notes of their own, in its colour and its size; null when the note is gone or no
 * longer holds them. `tall` is how tall the note was before the lines made it grow.
 */
export function splitNoteOps(l: Pick<Layout, "doc" | "tree" | "bounds">, id: ShapeId, pasted: string, nextId: () => ShapeId, tall = Infinity): { ops: DocOp[]; top: ShapeId[] } | null {
  const s = l.doc.get(id), parent = l.tree.parents.get(id), read = linesPasted(pasted);
  if (!isBox(s) || s.kind !== "sticky" || parent === undefined || !read) return null;
  const rest = withoutPaste(s.text ?? "", pasted);
  if (rest === null) return null;
  // As Tab does for the next note: a note that grew for a lot of words does not hand its height on.
  const size = { w: s.w, h: Math.min(s.h, tall, Math.max(s.w, 160)), ...(s.textSize ? { textSize: s.textSize } : {}) };
  const others = (into: ParentId): Rect[] => (l.tree.children.get(into) ?? []).flatMap((o) => { const b = l.doc.get(o); return isBox(b) && (o !== id || !!rest) ? [boxBounds(localMatrix(b), b.w, b.h)] : []; });
  const lay = (into: ParentId, x: number, y: number) => {
    const placed = listNotesOps(read, { doc: l.doc as Doc, tree: l.tree, parent: into, anchor: { x: 0, y: 0 }, nextId, base: s.fill, size });
    const tops = placed.ops.flatMap((op) => (op.op === "create" && isBox(op.shape) && placed.top.includes(op.id) ? [op.shape] : []));
    const x0 = Math.min(...tops.map((b) => b.x)), y0 = Math.min(...tops.map((b) => b.y));
    const block = { x, y, w: Math.max(...tops.map((b) => b.x + b.w)) - x0, h: Math.max(...tops.map((b) => b.y + b.h)) - y0 };
    // Down past whatever is in the way.
    const near = others(into);
    for (let i = 0; i <= near.length; i++) { const hit = near.filter((o) => overlaps(o, block)); if (!hit.length) break; block.y = Math.max(...hit.map((o) => o.y + o.h)) + LIST_GAP; }
    for (const b of tops) { b.x = Math.round(b.x - x0 + block.x); b.y = Math.round(b.y - y0 + block.y); }
    return { placed, block };
  };
  let out = lay(parent, rest ? s.x + s.w + LIST_GAP : s.x, s.y);
  // A frame without the room for them: they go on the board under it, rather than past its edge.
  const frame = parent === "root" ? undefined : l.doc.get(parent), at = parent === "root" ? undefined : l.bounds(parent);
  if (isBox(frame) && at && (out.block.x + out.block.w > frame.w || out.block.y + out.block.h > frame.h)) out = lay("root", at.x, at.y + at.h + LIST_GAP);
  const { placed } = out;
  if (rest) return { ops: [{ op: "update", id, patch: { text: rest } }, ...placed.ops], top: placed.top };
  const first = placed.notes[0];
  const ops = placed.ops.map((op): DocOp => {
    if (op.op !== "create" || op.id !== first || !isBox(op.shape)) return op;
    const { parent: into, x, y, w, h, fill, text } = op.shape;
    return { op: "update", id, patch: { parent: into, x, y, w, h, fill, text } };
  });
  return { ops, top: placed.top.map((t) => (t === first ? id : t)) };
}
