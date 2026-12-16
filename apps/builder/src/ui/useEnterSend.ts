import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

/**
 * Enter sends and Shift+Enter adds a line, in the textarea inside the returned ref's element.
 * The kit's TextArea takes no key handler, so the textarea is listened to directly. `send` may
 * change every render; the latest one runs.
 */
export function useEnterSend(send: () => void): RefObject<HTMLDivElement> {
  const boxRef = useRef<HTMLDivElement>(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const area = boxRef.current?.querySelector("textarea");
    if (!area) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      sendRef.current();
    };
    area.addEventListener("keydown", onKeyDown);
    return () => area.removeEventListener("keydown", onKeyDown);
  }, []);
  return boxRef;
}
