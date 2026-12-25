// A session with no cards yet opens ready to write in: the caret waits in the first lane's own field.
import { useEffect, useRef, type MutableRef } from "preact/hooks";

/** A touch screen would raise its keyboard over the board nobody has looked at yet. */
const touch = (): boolean => { try { return matchMedia("(pointer: coarse)").matches; } catch { return false; } };

/**
 * Once, when the board of a session entered from the list is first read (`cards` is null until then): with no card on it, focus
 * goes to the first lane's field, unless the person has put it somewhere already. The session's title is no such place: the
 * keyboard waits there while the board is read (Session.tsx). A board with cards is left to be read.
 */
export function useFirstField({ on, writable, cards, lanes }: { on: boolean; writable: boolean; cards: number | null; lanes: MutableRef<HTMLElement | null> }): void {
  const done = useRef(!on);
  useEffect(() => {
    if (done.current || cards === null || !writable) return;
    done.current = true;
    const now = document.activeElement;
    if (cards > 0 || touch() || (now && now !== document.body && !now.matches(":disabled, .heading h1"))) return;
    lanes.current?.querySelector<HTMLTextAreaElement>("section.lane:not([hidden]) .lane-add textarea")?.focus({ preventScroll: true });
  }, [cards === null, writable]);
}
