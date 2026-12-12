// "Change it by pointing" (docs/design/mini-vision/settings.html#point): Settings opened from a part lists only that part's rows
// (partFilter.ts, PartFilterList.tsx), and a row there opens its whole section with that one row lit. The section page then showed
// every row alike, so the part's other rows on it were lost among the rest. Here those rows are marked on the page, for as long as
// the part's list is showing, and a line above the section names the ones that are marked. It only marks: nothing is changed.
import { settingEl } from "./SettingsUi";
import type { PartFilter, PartFilterRow } from "./partFilter";

/** The attribute a marked row (or group) carries; partFilter.css draws it. */
export const PART_MARK_ATTR = "data-part-mark";

/** The part's rows that live in this section, in the part's order. None when no part is showing. */
export function partRowsHere(f: PartFilter | null | undefined, section: string): PartFilterRow[] {
  return f ? f.rows.filter((r) => r.section === section) : [];
}

/** "Look, Reduce transparency and Top-bar island". */
function listWords(titles: readonly string[]): string {
  if (titles.length <= 1) return titles[0] ?? "";
  return `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
}

/** What the line above the section says, for the rows found on it. Empty when none is. */
export function partMarksSay(name: string, titles: readonly string[]): string {
  return titles.length ? `Marked on this page for ${name}: ${listWords(titles)}.` : "";
}

/**
 * Mark the rows with these ids inside `root`, and keep marking them as the section draws more (a section can still be loading when
 * it opens). `onFound` hears the ids marked now, in the order given, each time that changes. Returns the cleanup, which takes every
 * mark it made away again.
 */
export function markPartRows(root: HTMLElement, ids: readonly string[], onFound?: (found: string[]) => void): () => void {
  const marked = new Set<HTMLElement>();
  let last = "";
  const apply = () => {
    const found: string[] = [];
    const now = new Set<HTMLElement>();
    for (const id of ids) {
      const el = settingEl(id, root);
      if (!el) continue;
      now.add(el);
      found.push(id);
      if (!el.hasAttribute(PART_MARK_ATTR)) el.setAttribute(PART_MARK_ATTR, "");
    }
    for (const el of marked) if (!now.has(el)) el.removeAttribute(PART_MARK_ATTR);
    marked.clear();
    for (const el of now) marked.add(el);
    const key = found.join("\n");
    if (key !== last) { last = key; onFound?.(found); }
  };
  apply();
  const mo = typeof MutationObserver === "function" ? new MutationObserver(apply) : undefined;
  mo?.observe(root, { childList: true, subtree: true });
  return () => {
    mo?.disconnect();
    for (const el of marked) el.removeAttribute(PART_MARK_ATTR);
    marked.clear();
  };
}
