// Ctrl or Cmd+P prints the invoice or quote that is open, not the app around it.
import { useEffect, useRef } from "preact/hooks";

export function usePrintKey(print: () => void): void {
  const now = useRef(print);
  now.current = print;
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      if (!e.repeat && !document.querySelector('[role="dialog"]')) now.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
}
