// The way back from a link: following a [[link]], or a note under "Linked from", leaves the note it was in, and one press goes back
// there. Only links make a trail. A note opened from the list, a search or anywhere else starts afresh, and nothing is kept.
import { useRef } from "preact/hooks";
import { isApplePlatform } from "@mini/kit";

/** As far back as anyone goes by hand. */
const MOST = 30;

/** Back, as this computer's own apps have it: Alt+Left, and ⌘[ on a Mac, where Alt+Left goes back a word. */
export const BACK_KEY = () => (isApplePlatform() ? "Mod+[" : "Alt+ArrowLeft");
export const isBack = (e: KeyboardEvent): boolean => !e.shiftKey && !e.defaultPrevented && !e.isComposing && (isApplePlatform()
  ? e.metaKey && !e.ctrlKey && !e.altKey && e.code === "BracketLeft"
  : e.altKey && !e.metaKey && !e.ctrlKey && e.key === "ArrowLeft");

/** A note that was left by a link, with the title it had then. */
export interface Left { id: string; title: string }

/** `openId`: the open note. `by(id, title)` is said just before a link opens note `id` from the note called `title`, with null when it could not be opened; `last` is the note to go back to. */
export function useLinkTrail(openId: string | null): { by: (id: string | null, title?: string) => void; last: Left | null } {
  const at = useRef<{ open: string | null; trail: Left[]; next: { id: string; from: string } | null }>({ open: openId, trail: [], next: null });
  const t = at.current;
  if (t.open !== openId) {
    // Read while drawing, so the note comes up with its way back and not a moment before it.
    if (openId !== null && t.next?.id === openId && t.open !== null) t.trail = [...t.trail, { id: t.open, title: t.next.from }].slice(-MOST);
    else if (openId !== null && t.trail[t.trail.length - 1]?.id === openId) t.trail = t.trail.slice(0, -1);
    else t.trail = [];
    t.open = openId;
    t.next = null;
  }
  return { by: (id, title = "") => { t.next = id === null ? null : { id, from: title }; }, last: t.trail[t.trail.length - 1] ?? null };
}
