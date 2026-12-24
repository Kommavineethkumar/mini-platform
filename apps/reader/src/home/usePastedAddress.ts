// Pasting a web address on the open-a-PDF screen, with the keyboard in no field: it lands where a path is typed, with "Get this
// PDF" beside it. Nothing is asked of a site before that press.
import { useEffect, useRef } from "preact/hooks";
import { webAddress } from "./webPdf";

export function usePastedAddress(take: ((address: string) => void) | undefined): void {
  const to = useRef(take);
  to.current = take;
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (!to.current || e.defaultPrevented || (e.target as Element | null)?.closest?.("input, textarea, [contenteditable]")) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!webAddress(text)) return;
      e.preventDefault();
      to.current(text.trim());
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, []);
}
