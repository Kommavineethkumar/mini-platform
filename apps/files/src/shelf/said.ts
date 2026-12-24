import { useEffect, useRef, useState } from "preact/hooks";

/**
 * Words for a screen reader about what arrived while the list was open. What was there at first is not announced, and neither is a
 * row without words. Several at once become one short line.
 */
export function useSaid(rows: readonly { id: string; words: string }[], ready: boolean): string {
  const known = useRef<Set<string>>();
  const [said, setSaid] = useState("");
  const key = rows.map((r) => r.id).join(" ");
  useEffect(() => {
    if (!ready) return;
    if (!known.current) { known.current = new Set(rows.map((r) => r.id)); return; }
    const fresh = rows.filter((r) => !known.current?.has(r.id));
    for (const row of fresh) known.current.add(row.id);
    const words = fresh.map((r) => r.words).filter(Boolean);
    if (words.length) setSaid(words.slice(0, 3).join(". ") + (words.length > 3 ? ", and more" : ""));
  }, [ready, key]);
  return said;
}

/** Whether this page is on screen. What arrives while it is not has not been looked at. */
export function useLooking(): boolean {
  const [on, setOn] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const look = () => setOn(document.visibilityState !== "hidden");
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  return on;
}
