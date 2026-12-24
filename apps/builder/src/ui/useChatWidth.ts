import { useEffect, useState } from "preact/hooks";
import { THREAD_WIDTH, chatRoom, fitChatWidth, readChatWidth } from "../core/chatWidth";

/** Where the chat's width is kept: what was kept when Builder opened, and a way to keep another (null forgets it). */
export interface ChatWidthStore { kept: unknown; set(width: number | null): Promise<void> }

/**
 * The chat column's width and the divider's ways to change it: drag, arrow keys, Home and End for the narrowest and widest, and
 * a double-click or Enter for the width it came with. The person's own width is kept once they let go. A window too small for it
 * shows less for as long as it is small. The kept width is read before the first frame, so the chat never opens at another one.
 */
export function useChatWidth(store: ChatWidthStore | undefined) {
  const [wanted, setWanted] = useState<number>(() => readChatWidth(store?.kept) ?? THREAD_WIDTH.start);
  const [room, setRoom] = useState(() => chatRoom(window.innerWidth));
  useEffect(() => {
    const measure = () => setRoom(chatRoom(window.innerWidth));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const width = fitChatWidth(wanted, room);
  // A write that fails still holds here, for as long as Builder is open.
  const keep = (to: number | null) => { void store?.set(to).catch(() => {}); };
  const reset = () => { setWanted(THREAD_WIDTH.start); keep(null); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Enter") { e.preventDefault(); reset(); return; }
    const to = e.key === "ArrowLeft" ? width - THREAD_WIDTH.step : e.key === "ArrowRight" ? width + THREAD_WIDTH.step
      : e.key === "Home" ? THREAD_WIDTH.min : e.key === "End" ? room : undefined;
    if (to === undefined) return;
    e.preventDefault();
    const next = fitChatWidth(to, room);
    if (next === width) return;
    setWanted(next);
    keep(next);
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const handle = e.currentTarget as HTMLElement;
    const from = e.clientX;
    let last = width;
    handle.setPointerCapture?.(e.pointerId);
    const move = (m: PointerEvent) => {
      const next = fitChatWidth(width + m.clientX - from, chatRoom(window.innerWidth));
      if (next === last) return;
      last = next;
      setWanted(next);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      if (last !== width) keep(last);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };
  return { width, max: room, reset, onKeyDown, onPointerDown };
}
