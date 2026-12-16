// Typeset Reader (Labs, `labsTypeset`): Find searches the article you are reading, so a match lands where you can see it
// (on the right page, when the article is shown as pages). The view (ui/Typeset.tsx) provides its finder only while shown.
// Main searches the original web page only when it is in front, never as a fallback from a Reader view. All on this device.
import { signal } from "@preact/signals";

/** What the find bar shows: whether there was a match, how many, and which one is shown (from 1). */
export interface FindResult { found: boolean; count: number; index?: number }

/** Find `text` in the article shown (the next match, or the one before with `backwards`); empty text clears the mark. */
export type ReaderFinder = (text: string, backwards: boolean) => FindResult;

/** The shown typeset article's finder, or null when no typeset page is shown. */
export const readerFinder = signal<ReaderFinder | null>(null);
