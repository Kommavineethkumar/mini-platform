// The whole text of a post its site sent in part or, for a site followed by its page, not at all. What was fetched stays at hand for
// this visit, so going back to a post does not ask its site again.
import { blocksText, countWords } from "../core/blocks";
import type { Block } from "../core/types";
import { wholePost } from "../view/savePage";
import { withoutTitle } from "./article";

export interface Whole { blocks: Block[]; words: number }

const KEEP = 20;
const visited = new Map<string, Whole>();

/** Throws a sentence for a person when there is nothing to show. */
export async function getWholePost(url: string, title: string): Promise<Whole> {
  const had = visited.get(url);
  if (had) return had;
  const { blocks } = await wholePost(url);
  if (!blocks.length) throw new Error("The page has no text that can be shown here. Open the page to read it.");
  const whole = { blocks: withoutTitle(blocks, title), words: countWords(blocksText(blocks)) };
  visited.set(url, whole);
  for (const old of visited.keys()) { if (visited.size <= KEEP) break; visited.delete(old); }
  return whole;
}

/** What was fetched is let go of: a test starts anew. */
export const forgetWhole = (): void => visited.clear();
