// Focus a frame (Labs, `labsFocus`, off by default): work on one frame with the rest of the board stepped back. Select a
// frame, or anything in one, and press Shift+F (or choose "Focus on this frame"): the view settles on the frame and
// everything outside it fades, so the frame reads as a page of its own. A small note at the top names the frame and
// who else has their pointer in it, with Done. Escape with nothing selected, Shift+F again or Done steps back out to
// where you were. It is a way of looking only: nothing on the board changes, nobody else sees it, and you can still
// select and edit anything, faded or not.
import type { CollabPeer } from "@mini/types";
import type { ParentId, Rect, ShapeId, Tree } from "./model";
import { pointOf } from "./rollcall";

/** The Canvas app's own Labs switch (manifest setting `labsFocus`): only an explicit `true` turns it on. */
export const focusLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsFocus === true;

/** How strongly what is outside the frame is drawn once focus has settled (1 is full strength). */
export const FOCUS_DIM = 0.2;
/** How long the rest of the board takes to fade out, or back in. */
export const FOCUS_MS = 240;
/** The space kept round the frame when the view settles on it, in screen pixels. */
export const FOCUS_PAD = 56;
/** The closest the view zooms in on a small frame. */
export const FOCUS_ZOOM_MAX = 2;

/** What the draw loop needs: the frame, when focus began (or ended), and whether it is ending. */
export interface FocusLook { id: ShapeId; /** Several at once, as a scene of a film has: these in place of `id`. */ ids?: readonly ShapeId[]; since: number; leaving: boolean }

type Kinds = { get(id: ShapeId): { kind: string } | undefined };

/**
 * The frame to focus on: the one selected frame, or the frame the first selected shape is in; with nothing selected,
 * the frame `under` names (the one at the middle of the view). Null when none of these is a frame.
 */
export function focusTarget(doc: Kinds, tree: Pick<Tree, "parents">, sel: readonly ShapeId[], under: ShapeId | "root" | null): ShapeId | null {
  const first = sel.find((id) => doc.get(id));
  if (first !== undefined) {
    if (doc.get(first)?.kind === "frame") return first;
    for (let p: ParentId | undefined = tree.parents.get(first); p && p !== "root"; p = tree.parents.get(p)) if (doc.get(p)?.kind === "frame") return p;
    return null;
  }
  return under && under !== "root" && doc.get(under)?.kind === "frame" ? under : null;
}

/** The frame and everything inside it, at any depth: what stays at full strength. */
export function focusKeep(tree: Pick<Tree, "children">, id: ShapeId): Set<ShapeId> {
  const keep = new Set<ShapeId>([id]), todo: ShapeId[] = [id];
  for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
    for (const c of tree.children.get(at) ?? []) if (!keep.has(c)) { keep.add(c); todo.push(c); }
  }
  return keep;
}

/** How far the rest of the board has stepped back, 0 (not at all) to 1 (fully), at time `now`. */
export function focusAmount(look: FocusLook, now: number, reduced: boolean): number {
  const t = reduced ? 1 : Math.min(1, Math.max(0, (now - look.since) / FOCUS_MS));
  const eased = 1 - (1 - t) * (1 - t);
  return look.leaving ? 1 - eased : eased;
}

/** The strength to draw a shape outside the frame at, for an amount of focus. */
export const focusAlpha = (amount: number): number => 1 - (1 - FOCUS_DIM) * Math.min(1, Math.max(0, amount));

/** The teammates whose pointer (or, with no pointer, the middle of their view) is inside `box`. */
export function peopleIn<P extends Pick<CollabPeer, "cursor" | "live">>(peers: readonly P[], box: Rect): P[] {
  return peers.filter((p) => {
    const at = pointOf(p);
    return !!at && at.x >= box.x && at.y >= box.y && at.x <= box.x + box.w && at.y <= box.y + box.h;
  });
}

/** The note's second part: who else is here, in words. */
export function hereWords(names: readonly string[]): string {
  if (!names.length) return "";
  if (names.length === 1) return `${names[0]} is here`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are here`;
  return `${names[0]} and ${names.length - 1} others are here`;
}
