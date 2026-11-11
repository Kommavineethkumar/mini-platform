// Keyboard helpers for the kit's menus and lists, so they behave like the system's own:
//  - typeahead: type the first letters of an item to move to it (NSMenu, Windows menus and list views all do this);
//  - list stepping: ArrowUp / ArrowDown / Home / End through a vertical list.
// Pure functions over labels and indexes: the components pass them in, so tests need no DOM.

/** Folds case and accents so "é" finds "Équipe" and "s" finds "Settings". */
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").toLocaleLowerCase().trimStart();

type KeyLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey"> & { isComposing?: boolean };

/**
 * The character a key press adds to a typeahead search, or null when the press is not one: a shortcut (Ctrl, ⌘ or
 * Alt held), a named key (Enter, ArrowDown, Dead …), an IME composition, a control character, or Space (which
 * presses the focused item).
 */
export function typeaheadChar(e: KeyLike): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  const k = e.key;
  if (typeof k !== "string" || [...k].length !== 1 || k === " " || /\p{C}/u.test(k)) return null;
  return k;
}

/**
 * The index a typeahead query lands on among `labels`, or -1 when nothing matches. `from` is the current index (-1
 * for none).
 *  - One character moves to the next item that starts with it, wrapping, so pressing "s" again goes on to the next "s".
 *  - Several characters ("se") keep the current item while it still matches, else move to the next match.
 *  - The same letter typed quickly ("sss") first looks for that exact prefix, then cycles through the items with
 *    that initial, as native lists do.
 */
export function matchTypeahead(labels: readonly string[], query: string, from: number): number {
  const q = fold(query);
  const n = labels.length;
  if (!q || !n) return -1;
  const items = labels.map(fold);
  const find = (needle: string, start: number): number => {
    for (let i = 0; i < n; i++) {
      const at = (((start + i) % n) + n) % n;
      if (items[at]!.startsWith(needle)) return at;
    }
    return -1;
  };
  const chars = [...q];
  if (chars.length === 1) return find(q, from + 1);
  const exact = find(q, Math.max(0, from));
  if (exact >= 0 || chars.some((c) => c !== chars[0])) return exact;
  return find(chars[0]!, from + 1);
}

/** Characters typed within `timeoutMs` of each other join into one typeahead query (500 ms, as in WAI-ARIA's examples). */
export function createTypeahead(timeoutMs = 500, now: () => number = () => Date.now()) {
  let query = "";
  let last = -Infinity;
  return {
    /** Adds a character and returns the whole query. */
    push(ch: string): string {
      const t = now();
      if (t - last > timeoutMs) query = "";
      last = t;
      query += ch;
      return query;
    },
    reset(): void { query = ""; last = -Infinity; },
  };
}

/**
 * Where a key moves in a vertical list of `count` items: ArrowDown and ArrowUp one step (stopping at the ends, or
 * wrapping when `loop`), Home to the first, End to the last. Null for any other key, or an empty list.
 */
export function listStep(key: string, index: number, count: number, loop = false): number | null {
  if (count <= 0) return null;
  const last = count - 1;
  const i = Math.min(index, last);
  switch (key) {
    case "Home": return 0;
    case "End": return last;
    case "ArrowDown": return i < 0 ? 0 : i >= last ? (loop ? 0 : last) : i + 1;
    case "ArrowUp": return i < 0 ? last : i === 0 ? (loop ? last : 0) : i - 1;
    default: return null;
  }
}
