// Motion of Files' own (docs/design/design-system/motion.md). Another file in the preview settles (App.tsx, `openedVisit`); the same
// file, taken from reading to editing and back by a press, fades in where it stands, so nothing moves under the caret.
import { SETTLE_SM, arrive, personActed, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** `visit` names the file on screen: a change of file closes the editor too, and that is not this. */
export function useEditFade(ref: RefObject<HTMLElement | null>, edit: boolean, visit: number): void {
  const last = useRef({ edit, visit });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { edit, visit };
    if (was.edit !== edit && was.visit === visit && ref.current && personActed()) arrive(ref.current);
  }, [edit, visit]);
}

/**
 * A press replaced what a sheet or a panel shows: another file, folder, way or side. It settles, the small step. `key` names what is
 * shown, and a change of it that nobody pressed for, or that came while typing, moves nothing. `beside`: what was replaced is not
 * `ref` but what stands around it in the same box, found by this selector.
 */
export function useSwapped(ref: RefObject<HTMLElement | null>, key: string, beside?: string): void {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    const box = ref.current;
    if (!box || !personActed()) return;
    if (!beside) { settle(box, SETTLE_SM); return; }
    for (const el of box.parentElement?.querySelectorAll<HTMLElement>(`:scope > ${beside}`) ?? []) settle(el, SETTLE_SM);
  }, [key]);
}
