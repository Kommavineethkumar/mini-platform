// Other words for a part of a teammate's app (docs/design/builder-team-apps.md, "Suggesting other words"): a comment that says which
// words to put where, so that its maker can put them in with one press and no model (core/words.ts `retext`).
import { testsRetold } from "./app/jobTests";
import { isRecord, line } from "./teamText";
import { retext, retextAsk } from "./words";

/** More than this is a rewrite, which a comment asks for. */
export const MAX_REWORD = 200;

export interface TeamWords { was: string; to: string }

export function readWords(raw: unknown): TeamWords | undefined {
  if (!isRecord(raw)) return undefined;
  const was = line(raw.was, MAX_REWORD + 1), to = line(raw.to, MAX_REWORD + 1);
  return was && to && was !== to && was.length <= MAX_REWORD && to.length <= MAX_REWORD ? { was, to } : undefined;
}

/** What such a comment says, also to a Builder that doesn't know of it, and the ask that stands for the change in the chat. */
export const wordsAsk = (w: TeamWords): string => retextAsk({ before: w.was, after: w.to });

/** The page with the new words, or null where the old ones don't stand in it once: its script writes them, they repeat, or they are gone. */
export function reworded(html: string, w: TeamWords): string | null {
  const got = retext(html, w.was, w.to);
  return "html" in got ? testsRetold(got.html, w.was, w.to) : null;
}

/** Words that a teammate can suggest others for: they stand in the page itself, once. What someone typed into the app does not. */
export const canReword = (html: string, was: string | undefined): was is string => Boolean(was && was.length <= MAX_REWORD && reworded(html, { was, to: `${was}.` }) !== null);
