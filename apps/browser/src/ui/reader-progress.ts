/** How far through the article the reader has scrolled, from 0 to 1. A page that doesn't scroll counts as read. */
export function readProgress(top: number, scrollHeight: number, clientHeight: number): number {
  const room = scrollHeight - clientHeight;
  if (!(room > 0)) return 1;
  return Math.min(1, Math.max(0, top / room));
}

/** Whole minutes still to read, from how far through the article the reader is and its total reading time. 0 when done. */
export function minutesLeft(progress: number, minutes: number | undefined): number {
  if (!minutes || !(minutes > 0) || !(progress < 1)) return 0;
  return Math.ceil((1 - Math.max(0, progress)) * minutes);
}

/** "1 word", "1,240 words": the article's length for the line under its title. Empty when the count isn't known. */
export function wordCount(words: number | undefined): string {
  if (!words || words < 1) return "";
  const n = Math.round(words);
  return `${n.toLocaleString("en-US")} ${n === 1 ? "word" : "words"}`;
}
