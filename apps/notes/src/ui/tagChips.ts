// How many tag chips the list shows at rest. The tags come most-used first (`tagCounts`); the rest wait behind one
// "+N more" chip, and the tag being filtered on is always shown, wherever it falls.

/** The tags shown before "+N more". */
export const TAG_LIMIT = 6;

/**
 * The tags to draw and how many wait behind "+N more". Folded, the first `TAG_LIMIT` show, plus an active tag that is
 * further down. A fold that would hide a single tag is not worth a chip, so `TAG_LIMIT + 1` tags or fewer all show.
 */
export function visibleTags<T extends { tag: string }>(tags: T[], active: string | null | readonly string[], expanded: boolean): { shown: T[]; hidden: number } {
  if (expanded || tags.length <= TAG_LIMIT + 1) return { shown: tags, hidden: 0 };
  const head = tags.slice(0, TAG_LIMIT);
  const on = typeof active === "string" ? [active] : active ?? [];
  const shown = [...head, ...tags.slice(TAG_LIMIT).filter((t) => on.includes(t.tag))];
  return { shown, hidden: tags.length - shown.length };
}
