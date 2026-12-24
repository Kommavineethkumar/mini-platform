// What a long settings list shows (pure, unit tested): the rows a search and a chip keep, and the few drawn before "Show all".

/** Rows drawn before "Show all": a settings card holds about six. */
export const LIST_SHOWN = 6;
/** How many rows make a list worth a find field and chips. Up to here "Show all" is quicker. */
export const FIND_FROM = 10;

export interface ListFilter<T> { id: string; label: string; keep: (row: T) => boolean }

/** True when `text` holds every word typed, in any order. Nothing typed keeps everything. */
export function matchWords(text: string, query: string): boolean {
  const hay = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export function narrow<T>(rows: readonly T[], ...keep: ((row: T) => boolean)[]): readonly T[] {
  return rows.filter((r) => keep.every((k) => k(r)));
}

/** The first rows, and any further down that must stay in sight, in the list's own order. */
export function foldRows<T>(rows: readonly T[], stays: (row: T) => boolean = () => false, most = LIST_SHOWN): readonly T[] {
  return rows.length <= most ? rows : rows.filter((r, i) => i < most || stays(r));
}

/** "3 of 24 apps match". Empty when none do, since the empty list says so itself. */
export function countLine(found: number, total: number, noun: readonly [one: string, many: string]): string {
  return found ? `${found} of ${total} ${noun[1]} ${found === 1 ? "matches" : "match"}` : "";
}
