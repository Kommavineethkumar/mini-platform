// What moves in conversations as briefs (docs/design/design-system/motion.md), in Board's Inbox and Portal's Messages alike: the
// answer to a press and nothing else. A message that comes by itself, a sync and typing move nothing.
import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { SETTLE_SM, personActed, settle, useListMotion } from "@mini/kit";

/** `ref` settles once when a press put it on the page: the screen a conversation gives way to, a message just sent. */
export function useArrived(ref: RefObject<HTMLElement | null>, when = true): void {
  useLayoutEffect(() => { if (when && ref.current && personActed()) settle(ref.current, SETTLE_SM); }, []);
}

/** The most things a log holds beside its messages: a note, the way to earlier ones. */
const IN_LOG = ["0", "1", "2", "3"];
/**
 * What stands in `log` slides the distance that `shown`, above it, pushed it. The log keeps its frame and clips them, so nothing is
 * drawn over what is above or below it. Returns a switch: `false` before a press that also scrolls the log, which has to land where it is measured.
 */
export function usePushedLog(log: RefObject<HTMLElement | null>, shown: string): (follow: boolean) => void {
  const follow = useRef(true);
  const [box] = useState<RefObject<HTMLElement | null>>(() => ({ get current() { return follow.current ? log.current : null; } }));
  useListMotion(box, IN_LOG, { selector: ":scope > *", layout: shown });
  return (on) => { follow.current = on; };
}
