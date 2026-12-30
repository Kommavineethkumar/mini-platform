// The panel's thread follows what is new to the bottom, but only for a reader who is already there. One who scrolled
// up keeps their place, and is offered the way back down.
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";

/** How close to the bottom (in px of scroll) still counts as reading the latest. */
export const FOLLOW_SLACK = 80;

/** Whether a scroller shows its end, or near enough that new content should carry the reader along. */
export function nearBottom(m: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">, slack = FOLLOW_SLACK): boolean {
  return m.scrollHeight - m.scrollTop - m.clientHeight < slack;
}

export interface FollowLatest {
  /** The thread's scroller: a callback ref, so the listeners follow whichever element is mounted. */
  attach: (node: HTMLDivElement | null) => void;
  /** The reader is away from the bottom: offer "Jump to latest". */
  away: boolean;
  /** Go to the bottom and follow again. */
  jump: () => void;
}

/**
 * Keeps the thread at its end. `chat` is the open chat (another one scrolls to the bottom once), `tick` changes when a
 * turn starts or a run moves on, and `live` says a run is writing, when the thread's own growth is followed too (the
 * reply flows in between ticks). `sent` counts the person's own messages: one more brings what they just said into view,
 * wherever they were reading. Scrolling is always instant, so there is nothing to switch off under Reduce Motion.
 */
export function useFollowLatest({ chat, tick, live, sent }: { chat: string; tick: string; live: boolean; sent: number }): FollowLatest {
  const el = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  const following = useRef(live);
  following.current = live;
  const detach = useRef<(() => void) | undefined>(undefined);
  const [away, setAway] = useState(false);

  const attach = useCallback((node: HTMLDivElement | null) => {
    detach.current?.();
    detach.current = undefined;
    el.current = node;
    if (!node) return;
    pinned.current = true;
    // How high the thread's view was when last looked at. A longer message in the box under it takes some of that away, and nobody
    // scrolled: a reader at the end stays there. Farther up than what it took, they did scroll.
    let view = node.clientHeight;
    const read = () => {
      const lost = view - node.clientHeight;
      view = node.clientHeight;
      if (pinned.current && lost > 0 && nearBottom(node, FOLLOW_SLACK + lost)) node.scrollTop = node.scrollHeight;
      pinned.current = nearBottom(node);
      setAway(!pinned.current);
    };
    node.addEventListener("scroll", read, { passive: true });
    const grown = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(() => {
      // A run is writing and the reader is with it: stay at the end. Otherwise the thread changed under a reader who
      // did not scroll (a fold they opened), so only note where that leaves them.
      if (following.current && pinned.current) node.scrollTop = node.scrollHeight;
      else read();
    });
    grown?.observe(node, { childList: true, subtree: true, characterData: true });
    const sized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => {
      view = node.clientHeight;
      if (pinned.current) node.scrollTop = node.scrollHeight;
      read();
    });
    sized?.observe(node);
    detach.current = () => {
      node.removeEventListener("scroll", read);
      sized?.disconnect();
      grown?.disconnect();
    };
  }, []);

  const jump = useCallback(() => {
    const node = el.current;
    pinned.current = true;
    if (node) node.scrollTop = node.scrollHeight;
    setAway(false);
  }, []);

  // Layout effects run with the commit, before the observer above hears of it, so `pinned` is still what the reader
  // chose when the new content is measured.
  useLayoutEffect(jump, [chat]);
  const said = useRef({ chat, sent });
  useLayoutEffect(() => {
    if (said.current.chat === chat && sent === said.current.sent + 1) jump();
    said.current = { chat, sent };
  }, [chat, sent]);
  useLayoutEffect(() => {
    const node = el.current;
    if (node && pinned.current) node.scrollTop = node.scrollHeight;
  }, [tick]);

  return { attach, away, jump };
}
