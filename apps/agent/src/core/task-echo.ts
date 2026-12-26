import type { Step } from "./types";

/** Words that say nothing about what a task is for. */
const FILLER = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "that", "this", "it", "is", "are", "be", "any", "all",
  "if", "by", "as", "at", "from", "you", "your", "what", "which", "might", "may", "can", "like", "such", "then", "back",
]);

/** How much of the delegated task's wording must already be in the sub-agent's own task. */
export const ECHO_SHARE = 0.7;
/** Tasks shorter than this many meaningful words are too short to compare. */
const MIN_WORDS = 4;

function words(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().match(/[\p{L}\p{M}\p{N}_./-]+/gu) ?? []) {
    const bare = w.replace(/^[./-]+|[./-]+$/g, "");
    if (bare.length > 1 && !FILLER.has(bare)) out.add(bare);
  }
  return out;
}

/**
 * True when a sub-agent hands on what is in effect the task it was given itself:
 * most of the new task's words are already in its own. A narrower part of the
 * task shares the subject but is much shorter than the whole, so the two must
 * also be of similar size.
 */
export function echoesOwnTask(own: string, delegated: string): boolean {
  const mine = words(own);
  const theirs = words(delegated);
  if (mine.size < MIN_WORDS || theirs.size < MIN_WORDS) return false;
  let shared = 0;
  for (const w of theirs) if (mine.has(w)) shared++;
  return shared / theirs.size >= ECHO_SHARE && theirs.size * 2 >= mine.size;
}

/**
 * True once a run has finished a call to one of the person's apps itself. The
 * loop's own tools (checklist, delegation, questions) are not work on the task,
 * and neither is a call that was refused before it ran.
 */
export function hasOwnToolWork(steps: readonly Pick<Step, "kind" | "virtual" | "status">[]): boolean {
  return steps.some(s => s.kind === "tool" && !s.virtual && (s.status === "ok" || s.status === "error"));
}
