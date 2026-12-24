// Search settings: the settings opened from it lately, newest first, listed when the empty field gets the keyboard. Only which section
// and row, on this device; the names shown are read from the section list each time, so a renamed setting shows its name now.
import type { SearchableSection, SettingsHit } from "./search";

export const RECENT_KEY = "mini.settings.recentPicks";
export const MAX_RECENT = 4;

/** One pick: the section, and the row in it with the words it was found by, when it had one. */
export interface RecentPick { value: string; row?: string; match?: string }

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const local = (): Store | undefined => { try { return globalThis.localStorage; } catch { return undefined; } };
const text = (v: unknown): v is string => typeof v === "string" && !!v && v.length <= 200;

function pickFrom(x: unknown): RecentPick[] {
  if (!x || typeof x !== "object") return [];
  const { value, row, match } = x as Record<string, unknown>;
  return text(value) ? [{ value, ...(text(row) ? { row } : {}), ...(text(match) ? { match } : {}) }] : [];
}

export function readRecent(store: Store | undefined = local()): RecentPick[] {
  try {
    const v: unknown = JSON.parse(store?.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.flatMap(pickFrom).slice(0, MAX_RECENT) : [];
  } catch { return []; }
}

/** Put a pick at the front, once however often or by whatever words it was found; returns the new list. */
export function rememberPick({ value, row, match }: RecentPick, store: Store | undefined = local()): RecentPick[] {
  const pick: RecentPick = { value, ...(row ? { row } : {}), ...(match ? { match } : {}) };
  const next = [pick, ...readRecent(store).filter((p) => p.value !== value || p.row !== row)].slice(0, MAX_RECENT);
  try { store?.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* kept for this visit */ }
  return next;
}

export function forgetRecent(store: Store | undefined = local()): void {
  try { store?.removeItem(RECENT_KEY); } catch { /* nothing to forget */ }
}

/** The picks as results. One whose section is not listed now (an app removed, a lab off) is left out. */
export function recentHits(picks: readonly RecentPick[], sections: readonly SearchableSection[]): SettingsHit[] {
  return picks.flatMap((p) => {
    const s = sections.find((x) => x.value === p.value);
    return s ? [{ value: s.value, label: s.label, icon: s.icon, match: p.match, ...(p.row ? { row: p.row } : {}), score: 0 }] : [];
  });
}
