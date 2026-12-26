// What moves in Invoices, on the kit's blocks (docs/design/design-system/motion.md): the list, one invoice and the form take each other's
// place, and what a press changed on one of them comes, goes or slides (the kit's useListMotion). All of it answers a press: what the
// Agent or another window changed is simply there, and nothing moves while someone types.
import { personActed, SETTLE_SM, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** Another screen in `page` settles into place. Its column does so and not the page, which also holds the dialogs and messages. `later`: it is still being read, and settles by itself. */
export function useScreen(page: RefObject<HTMLElement | null>, screen: string, later: boolean): void {
  const last = useRef(screen);
  useLayoutEffect(() => {
    const was = last.current;
    last.current = screen;
    const column = !later && was && screen && was !== screen && personActed() ? page.current?.querySelector<HTMLElement>(":scope > .column") : null;
    if (column) settle(column, SETTLE_SM);
  }, [screen]);
}

/** `ref` settles when it shows something else. `shows` is empty while that is being read; `arrives`: also the first time it is there. */
export function useShown(ref: RefObject<HTMLElement | null>, shows: string, arrives = false): void {
  const last = useRef("");
  useLayoutEffect(() => {
    const was = last.current;
    if (!shows || shows === was) return;
    last.current = shows;
    if ((was || arrives) && ref.current && personActed()) settle(ref.current, SETTLE_SM);
  }, [shows]);
}
