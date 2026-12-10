// Capital in plain sentences (Labs, `labsCapitalWords`): what the Patterns page shows while the lab is on.
// Pure apart from the two small storage helpers: no network, no model, no SDK.
//
// - The Sentences / Numbers switch: both together (the default), the sentences alone, or the numbers alone. The choice is
//   remembered on this device only (the app's own localStorage), never synced to another device or workspace.
// - In a narrow pane the sentences lead: with both chosen, the numbers fold under a "Show the numbers" disclosure.

export type WordsView = "both" | "sentences" | "numbers";

export const WORDS_VIEWS: { value: WordsView; label: string }[] = [
  { value: "both", label: "Both" },
  { value: "sentences", label: "Sentences" },
  { value: "numbers", label: "Numbers" },
];

/** Where the choice is kept on this device. */
export const WORDS_VIEW_KEY = "capital.labsCapitalWords.view";

/** A pane narrower than this is narrow: the sentences lead and the numbers fold away. */
export const NARROW_MAX_PX = 639;
export const NARROW_QUERY = `(max-width: ${NARROW_MAX_PX}px)`;

const isView = (v: unknown): v is WordsView => v === "both" || v === "sentences" || v === "numbers";

type Reader = Pick<Storage, "getItem">;
type Writer = Pick<Storage, "setItem">;

/** This device's storage for the app, or null where there is none or it is blocked. */
export function deviceStore(): Storage | null {
  try { return (globalThis as { localStorage?: Storage }).localStorage ?? null; } catch { return null; }
}

/** The remembered choice; anything missing, unreadable or unknown is "both". */
export function readWordsView(store: Reader | null = deviceStore()): WordsView {
  try { const v = store?.getItem(WORDS_VIEW_KEY); return isView(v) ? v : "both"; } catch { return "both"; }
}

/** Remember the choice on this device; a blocked store keeps it for this visit only. */
export function saveWordsView(view: WordsView, store: Writer | null = deviceStore()): void {
  try { store?.setItem(WORDS_VIEW_KEY, view); } catch { /* blocked: the choice lasts this visit */ }
}

/** How the numbers appear: shown in full, folded under "Show the numbers", or not at all. */
export type NumbersShown = "shown" | "folded" | "hidden";

export interface WordsLayout {
  sentences: boolean;
  numbers: NumbersShown;
  /** Whether a sentence can light its rows: only where the rows can be seen (or unfolded). */
  rowsReachable: boolean;
}

/** What the Patterns page shows for a choice, in a wide or a narrow pane. */
export function wordsLayout(view: WordsView, narrow: boolean): WordsLayout {
  if (view === "sentences") return { sentences: true, numbers: "hidden", rowsReachable: false };
  if (view === "numbers") return { sentences: false, numbers: "shown", rowsReachable: true };
  return { sentences: true, numbers: narrow ? "folded" : "shown", rowsReachable: true };
}
