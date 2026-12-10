// Typeset Reader (Labs, `labsTypeset`): find in page while the typeset article is shown. The Browser's find bar normally
// searches the web page behind Reader; with the typeset page in front, it searches the article you are reading instead, so a
// match lands where you can see it (on the right page, when the article is shown as pages). The view (ui/Typeset.tsx) puts its
// finder here while it is shown and takes it away when it goes; ui/Main.tsx asks it before asking the page. All on this device.
import { signal } from "@preact/signals";

/** What the find bar shows: whether there was a match, how many, and which one is shown (from 1). */
export interface FindResult { found: boolean; count: number; index?: number }

/** Find `text` in the article shown (the next match, or the one before with `backwards`); empty text clears the mark. */
export type ReaderFinder = (text: string, backwards: boolean) => FindResult;

/** The shown typeset article's finder, or null when no typeset page is shown. */
export const readerFinder = signal<ReaderFinder | null>(null);
