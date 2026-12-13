// Kin round one hundred and twenty-nine (shell LABS-BUILT): a view that takes a tab over may be told where the tab goes in its
// own row of tabs (`tabIndex` on the take-over params, CONTRACT § view.params). Pure: no signals, unit-tested.

/** The largest `tabIndex` taken; anything else (not a whole number, negative, larger) is ignored, as an older Browser does. */
export const TAB_INDEX_MAX = 10_000;

/** A `tabIndex` from view params, or null when it is absent or not a place. */
export function tabIndexOf(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= TAB_INDEX_MAX ? v : null;
}

/** Kin round one hundred and thirty-two: `tabPinned` on the take-over params says the tab was pinned in this view's row. */
export const tabPinnedOf = (v: unknown): boolean => v === true;

/**
 * Where to move `tabId` in the whole list (`order` of the `moveTo` action) so that it is `index` (0 first) in the row of tabs
 * `mine` says this view holds, clamped to that row as it is now (without the tab itself). Null when nothing should move: the
 * tab is not in the list, the row holds no other tab, or the tab already stands at that place in the row. Kin round one
 * hundred and thirty-two: pinned tabs lead the list, so the place is clamped to the row's pinned tabs for a pinned tab and to
 * the rest for any other, and the place found is the one the tab keeps once the list puts its pinned tabs first again.
 */
export function rowOrder(list: readonly { id: string; pinned?: boolean }[], tabId: string, index: number, mine: (id: string) => boolean): number | null {
  const from = list.findIndex((t) => t.id === tabId);
  const tab = list[from];
  if (!tab) return null;
  const others = list.filter((t) => t.id !== tabId);
  const row = others.filter((t) => mine(t.id));
  const last = row[row.length - 1];
  if (!last) return null;
  const lead = row.filter((t) => t.pinned === true).length;
  const [lo, hi] = tab.pinned === true ? [0, lead] : [lead, row.length];
  const at = Math.max(lo, Math.min(hi, Math.floor(index)));
  // Already at that place in the row (tabs of other views between them do not count): nothing moves.
  if (list.filter((t) => t.id === tabId || mine(t.id)).findIndex((t) => t.id === tabId) === at) return null;
  const before = row[at];
  const order = before ? others.indexOf(before) : others.indexOf(last) + 1;
  return order === from ? null : order;
}
