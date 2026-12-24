// `find.text {text}` (CONTRACT § 3.8): another app's text to look for in the workspace folder, such as a word selected in Terminal.
/** The longest text looked for; the search itself takes one line. */
const FIND_MAX = 200;

/** The text to fill in, or null when it is not one line of something to find. */
export function findAsked(data: unknown): string | null {
  const text = (data as { text?: unknown } | null | undefined)?.text;
  if (typeof text !== "string") return null;
  const line = text.trim();
  return line && line.length <= FIND_MAX && !/[\p{Cc}\u2028\u2029]/u.test(line) ? line : null;
}
