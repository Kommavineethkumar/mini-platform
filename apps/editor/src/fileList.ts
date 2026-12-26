// The file list can be put away in a wide window too, for the whole width to read or write in, and it stays away until the person brings
// it back, also in the next Editor opened. A narrow window has no room for both: there it starts away and lies over the file while open,
// and what is done with it there is not kept.
import { SETTLE_SM, personActed, settle } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { slideFrom } from "./motion";

/** Where the choice for a wide window is kept: `true` while the list is away. */
export const LIST_AWAY_KEY = "files.away";

export interface ListKv { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> | unknown }

export function useFileList(compact: boolean, kv: ListKv | null | undefined): { shown: boolean; show: (on: boolean) => void; toggle: () => void } {
  const [shown, show] = useState(true);
  const away = useRef(false), pressed = useRef(false);
  const narrow = useRef(compact);
  narrow.current = compact;
  useEffect(() => { show(!compact && !away.current); }, [compact]);
  useEffect(() => {
    let left = false;
    void (async () => (await kv?.get(LIST_AWAY_KEY)) === true)().then((was) => {
      // A press made while this was read is the newer word.
      if (left || !was || pressed.current) return;
      away.current = true;
      if (!narrow.current) show(false);
    }, () => { /* nothing kept can be read: the list is there */ });
    return () => { left = true; };
  }, []);
  const toggle = () => {
    const on = !shown;
    show(on);
    if (compact) return;
    pressed.current = true;
    away.current = !on;
    void (async () => { await kv?.set(LIST_AWAY_KEY, !on); })().catch(() => { /* it holds for this window only */ });
  };
  return { shown, show, toggle };
}

/** The most the file travels, in px: its right edge stays where it is, so a slide over the whole width of the list would carry the buttons there out and back. */
const FEW = 24;

/** In a wide window the file comes a short part of the way over to the room the list left, or makes for it, and the list settles in. The text never changes its size on the way. */
export function useListSlides(list: RefObject<HTMLElement | null>, file: RefObject<HTMLElement | null>, shown: boolean, compact: boolean): void {
  const last = useRef({ shown, compact, width: 0 });
  useLayoutEffect(() => {
    const was = last.current, width = list.current?.offsetWidth || was.width;
    last.current = { shown, compact, width };
    if (was.shown === shown || compact || was.compact || !file.current || !width || !personActed()) return;
    slideFrom(file.current, Math.min(width, FEW) * (shown ? -1 : 1));
    if (shown && list.current) settle(list.current, SETTLE_SM);
  }, [shown, compact]);
}
