// Which tabs opened in the background and deserve a scroll into view. Driven by the entries data (not by row mounts), so a layout
// switch, a fold or a restore never reads as "new".
export interface TrackedTab { key: string; selected?: boolean; openedAt?: number; snoozed?: boolean }
export interface NewRowInput { tabs: readonly TrackedTab[]; scopeKey: string; now: number }

/** A tab older than this when first seen is a restore, not something just opened. */
export const FRESH_MS = 10_000;
/** More new tabs than this at once is a bulk open or restore; none of them is revealed. */
export const MAX_BATCH = 3;

export function createNewRowTracker() {
  let scope: string | null = null;
  let seen = new Set<string>();
  return {
    /** Records the tabs and returns the keys to reveal (usually none). The first call, and the first after a scope change, only records. */
    next({ tabs, scopeKey, now }: NewRowInput): string[] {
      const baseline = scope !== scopeKey;
      if (baseline) { scope = scopeKey; seen = new Set(); }
      const fresh: string[] = [];
      for (const tab of tabs) {
        if (seen.has(tab.key)) continue;
        seen.add(tab.key);
        if (baseline || tab.selected || tab.snoozed) continue;
        if (tab.openedAt !== undefined && now - tab.openedAt > FRESH_MS) continue;
        fresh.push(tab.key);
      }
      return fresh.length > MAX_BATCH ? [] : fresh;
    },
  };
}
