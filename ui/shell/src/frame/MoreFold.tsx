// The More… row of a long shell menu (menuFold.ts): it stands where the folded rows go, and pressing it shows them there, in
// the same pop-up (the kit has no submenus). Focus moves to the first row shown, which now stands where More… stood, so the
// keyboard carries on from the same place. The menu decides whether to fold (`folds`); this only folds and reveals.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { MenuItem } from "@mini/kit";
import { MORE_LABEL, useMoreFold } from "./menuFold";

export function MoreFold({ children }: { children: ComponentChildren }) {
  const [open, reveal] = useMoreFold();
  // A hidden mark that stays put while the row turns into the rows it hid: the first menu row after it gets focus.
  const mark = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (!open || !pressed.current) return;
    pressed.current = false;
    let el = mark.current?.nextElementSibling ?? null;
    while (el && el.getAttribute("role") !== "menuitem") el = el.nextElementSibling;
    (el as HTMLElement | null)?.focus();
  }, [open]);
  return (
    <>
      <span ref={mark} hidden />
      {open ? children : <MenuItem icon="more" onClick={() => { pressed.current = true; reveal(); }}>{MORE_LABEL}</MenuItem>}
    </>
  );
}
