// What ended on Home and was seen ("Got it", or read where it is listed): a poll that closed, a look back that closed. Kept on this
// computer, for each kind under a key of its own; the last 40 are enough, since such a row leaves Home by itself after a few days.
import { signal } from "@preact/signals";

const KEPT = 40;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;

export interface SeenEnds { has: (mark: string) => boolean; add: (marks: readonly string[]) => void; /** Not seen after all. */ drop: (mark: string) => void; /** Read it from the computer again, for tests. */ again: () => void }
export function seenEnds(key: string): SeenEnds {
  // Another window may have added some since.
  const kept = (): string[] | null => { try { const v: unknown = JSON.parse(ls?.getItem(key) ?? "null"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null; } catch { return null; } };
  const seen = signal<string[]>(kept() ?? []);
  // Only the other windows are told of what one of them keeps.
  if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === key) seen.value = kept() ?? []; });
  return {
    has: (mark) => seen.value.includes(mark),
    add: (marks) => {
      const have = kept() ?? seen.peek(), more = marks.filter((m) => !have.includes(m));
      if (!more.length) { if (marks.some((m) => !seen.peek().includes(m))) seen.value = have; return; }
      seen.value = [...have, ...more].slice(-KEPT);
      try { ls?.setItem(key, JSON.stringify(seen.peek())); } catch { /* kept for this window */ }
    },
    drop: (mark) => {
      seen.value = (kept() ?? seen.peek()).filter((m) => m !== mark);
      try { ls?.setItem(key, JSON.stringify(seen.peek())); } catch { /* kept for this window */ }
    },
    again: () => { seen.value = kept() ?? []; },
  };
}
