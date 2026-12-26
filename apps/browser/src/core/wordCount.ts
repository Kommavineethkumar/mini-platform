// Apart from lookAgain.ts, whose words for times in every language cost more to load than what reads a page for another app may use.
/** Words in a paragraph: tokens with a letter, plus one per two characters of a script written without spaces. */
export function wordCount(paragraph: string): number {
  const dense = (paragraph.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu) ?? []).length;
  return paragraph.split(/\s+/).filter((w) => /\p{L}/u.test(w) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(w)).length + Math.floor(dense / 2);
}
