// Motion of the preview in Files (docs/design/design-system/motion.md). Another file settles (App.tsx, `openedVisit`); this is the same
// file, taken from reading to editing and back by a press: it fades in where it stands, so nothing moves under the caret.
import { arrive, personActed } from "@mini/kit";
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
