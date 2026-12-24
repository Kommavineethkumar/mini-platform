// The marks a list puts before its words, for a list pasted into a lane (CardField.tsx) and a text another app sent (textCards.ts).

/** A bullet or a number, then a tick box. A dash, star or number is a mark only with a space after it, so "3 rooms", "-5 degrees"
 *  and "*now*" are words. */
const BULLET = /^(?:[-*\u2013](?=\s|$)|[\u2022\u25e6\u25aa\u2023])\s*/u;
const NUMBER = /^(\d{1,3})[.)](?=\s|$)\s*/;
const TICK_BOX = /^(?:\[[ xX]?\](?=\s|$)|[\u2610\u2611\u2612])\s*/u;

/** Whether numbers before these lines count them: one number alone is a mark only when it is 1, so "3. October" among plain lines
 *  keeps its number. */
function counts(lines: readonly string[]): boolean {
  const numbers = lines.flatMap((l) => NUMBER.exec(l.replace(BULLET, ""))?.[1] ?? []);
  return numbers.length > 1 || numbers[0] === "1";
}

/** The lines of a list as words alone; a line that held only a mark comes back empty. */
export function withoutMarks(lines: readonly string[]): string[] {
  const counted = counts(lines), bare = lines.map((l) => l.replace(BULLET, ""));
  return bare.map((l) => (counted ? l.replace(NUMBER, "") : l).replace(TICK_BOX, ""));
}

/** Which of these lines start an item of a list. */
export function listItems(lines: readonly string[]): boolean[] {
  const counted = counts(lines);
  return lines.map((l) => BULLET.test(l) || TICK_BOX.test(l) || (counted && NUMBER.test(l)));
}
