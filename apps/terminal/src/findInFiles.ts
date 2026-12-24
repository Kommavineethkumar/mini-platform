// "Find in files" for a word or a short line selected in the output: the Editor opens its search with it (`find.text`, CONTRACT § 3.8).
/** The Editor's own limit for a selection its search takes. */
const MAX = 100;
/** The text to look for, or null when the selection is not one short line. */
export function findable(selected: string): string | null {
  const text = selected.trim();
  return text.length >= 2 && text.length <= MAX && !/[\p{Cc}\u2028\u2029]/u.test(text) ? text : null;
}
export const findSend = (text: string): { intent: "find.text"; data: Record<string, unknown> } => ({ intent: "find.text", data: { text } });
