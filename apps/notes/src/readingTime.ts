// How long a note takes to read, for the line under the editor ("240 words · 1 min read").

/** Words a person reads in a minute: a common, unhurried figure for screen reading. */
export const WORDS_PER_MINUTE = 220;

/** Whole minutes to read `words` words, at least one for any text; 0 for an empty note. */
export function readingMinutes(words: number): number {
  if (!(words > 0)) return 0;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** The words and reading time as people say them: "1 word", "240 words · 1 min read". */
export function wordsLine(words: number): string {
  const count = `${words} ${words === 1 ? "word" : "words"}`;
  const minutes = readingMinutes(words);
  return minutes ? `${count} · ${minutes} min read` : count;
}
