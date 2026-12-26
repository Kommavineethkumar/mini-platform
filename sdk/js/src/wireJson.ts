// What an app sends to the host as JSON.
/** Half of an emoji (or of any character past U+FFFF) as JSON writes it. A backslash the text itself holds matches too, at no harm. */
const HALF = /\\ud[89a-f][0-9a-f]{2}/;
const halves = (s: string): string => s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");

/**
 * `value` as JSON the host can read. Text cut to a length can end in half an emoji, and one such half anywhere made the host
 * refuse the whole request, so a chat, a task or a note was not saved: the half goes as U+FFFD, as UTF-8 writes it.
 */
export function wireJson(value: unknown): string {
  const s = JSON.stringify(value);
  return s && HALF.test(s) ? JSON.stringify(value, (_key, v: unknown) => (typeof v === "string" ? halves(v) : v)) : s;
}
