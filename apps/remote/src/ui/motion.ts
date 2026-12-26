// Motion for what changes live in Remote (docs/design/design-system/motion.md). What the person's own press changed moves: it settles,
// and what stands around it makes room (the kit's useListMotion and useMakesRoom). What changes by itself, because the computer
// said something new, only fades in where it stands: nothing travels on a screen nobody touched.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { SETTLE_SM, arrive, personActed, settle } from "@mini/kit";

/** What `ref` holds is about something else now (`about`): it settles when the person picked that, and fades in when it came by itself. `parts`: only these in it. */
export function useAbout(ref: RefObject<HTMLElement | null>, about: string, parts?: string): void {
  const last = useRef(about);
  useLayoutEffect(() => {
    if (last.current === about) return;
    last.current = about;
    const box = ref.current;
    if (!box) return;
    if (parts) for (const el of box.querySelectorAll<HTMLElement>(parts)) arrive(el);
    else if (personActed()) settle(box, SETTLE_SM);
    else arrive(box);
  }, [about]);
}

/** Rows that came by themselves fade in where they stand. `keys` are the rows `rows` finds in `box`, in order; those that a press brought are useListMotion's. Another `view` shows other rows, and none of them came. */
export function useCame(box: RefObject<HTMLElement | null>, keys: readonly string[], rows: string, view = ""): void {
  const had = useRef<{ view: string; keys: ReadonlySet<string> } | null>(null);
  useLayoutEffect(() => {
    const before = had.current;
    had.current = { view, keys: new Set(keys) };
    if (!before || before.view !== view || !box.current || personActed()) return;
    const drawn = [...box.current.querySelectorAll<HTMLElement>(rows)].filter((el) => !el.closest("[data-exit]"));
    keys.forEach((k, i) => { if (!before.keys.has(k) && drawn[i]) arrive(drawn[i]); });
  }, [view, keys.join("\u0001")]);
}
