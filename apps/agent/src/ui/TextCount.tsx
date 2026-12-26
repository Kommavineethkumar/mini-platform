/** The message box shows its length only once a message gets long, so short notes keep a quiet toolbar. */
export const COUNT_FROM_CHARS = 280;

/** Words in a text: runs of non-space characters. */
export function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** "1,204 characters · 210 words", or undefined while the text is short. */
export function countLine(text: string): string | undefined {
  if (text.length < COUNT_FROM_CHARS) return undefined;
  const w = wordCount(text);
  return `${text.length.toLocaleString()} characters · ${w.toLocaleString()} ${w === 1 ? "word" : "words"}`;
}

/** A quiet word count in the message box's toolbar, for long messages. */
export function TextCount({ text }: { text: string }) {
  const line = countLine(text);
  if (!line) return null;
  const w = wordCount(text);
  return <span class="ag-text-count" role="status" aria-live="off" title={line}>{w.toLocaleString()} {w === 1 ? "word" : "words"}</span>;
}
