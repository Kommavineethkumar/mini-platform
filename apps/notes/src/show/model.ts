// "Show me that note": the Agent (or a routine, or another app) puts one note in front of the person, as it is, as slides, in the
// writing mode, or read aloud. Nothing in the note changes. The worker checks the note and opens the view (notes.show.v1); the
// view starts what was asked once the note is there (useShow.ts). Pure: no SDK, no DOM.
export const WAYS = ["page", "slides", "writing", "aloud"] as const;
export type Way = (typeof WAYS)[number];
export interface ShowInput { id?: string; title?: string; as?: Way }
export interface Shown { id: string; way: Exclude<Way, "page"> }

/** What was asked for stays asked for this long. A view that Mini opens again later, with the same words, only shows the note. */
export const FRESH_MS = 30_000;

export function wayOf(raw: unknown): Way {
  if (raw === undefined || raw === null) return "page";
  const way = WAYS.find((w) => w === raw);
  if (!way) throw Object.assign(new Error(`as must be one of ${WAYS.join(", ")}`), { code: "invalid_input" });
  return way;
}
/** The view's params for it. */
export const showParams = (id: string, way: Way, now: number): Record<string, unknown> => (way === "page" ? { noteId: id } : { noteId: id, show: way, at: now });
/** What a view's params ask for, while that is still new. */
export function askedToShow(params: unknown, now: number): Shown | null {
  const p = (params ?? {}) as { noteId?: unknown; show?: unknown; at?: unknown };
  if (typeof p.noteId !== "string" || typeof p.at !== "number" || Math.abs(now - p.at) > FRESH_MS) return null;
  return p.show === "slides" || p.show === "writing" || p.show === "aloud" ? { id: p.noteId, way: p.show } : null;
}

const plain = (s: string): string => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
/** The one note of that title, or what to do about there being none or several. */
export function noteCalled<N extends { id: string; title: string }>(title: string, found: readonly N[]): N {
  const same = found.filter((n) => plain(n.title) === plain(title)), [one] = same;
  if (one && same.length === 1) return one;
  if (one) throw Object.assign(new Error(`${same.length} notes are called “${title.trim()}”. Give the id of one: ${same.slice(0, 5).map((n) => n.id).join(", ")}.`), { code: "invalid_input" });
  throw Object.assign(new Error(`There is no note called “${title.trim()}”. Find it with notes.search.v1 and give its id.`), { code: "not_found" });
}
