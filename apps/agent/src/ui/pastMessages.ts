// Up in an empty message box brings back what the person said earlier in this chat, to send again or change. Pure: the
// message box (Composer.tsx) keeps where it is and puts the words in.

/** What the person said here, oldest first. The same words twice in a row count once. */
export function pastMessages(items: readonly { kind: string; text?: string }[]): string[] {
  return items.flatMap((x) => (x.kind === "user" ? [(x.text ?? "").trim()] : [])).filter((t, i, all) => t !== "" && t !== all[i - 1]);
}

/**
 * Whether Up (or Down) in a box that shows an earlier message goes on to the next one, or is left to move the caret: on a
 * line with another above (below) it, or from the middle of a line that may wrap, it is the caret's.
 */
export function leavesText(text: string, from: number, to: number, up: boolean): boolean {
  if (from !== to || (up ? text.slice(0, from) : text.slice(from)).includes("\n")) return false;
  return text.includes("\n") || from === 0 || from === text.length;
}

export interface Recalled { at: number; text: string }

/**
 * The message Up or Down goes to, or undefined when the key is the caret's: the words in the box are the person's own, or
 * there is nothing older. Past the newest is the empty box it began from (`text: ""`).
 */
export function recallStep(past: readonly string[], box: { text: string; from: number; to: number }, last: Recalled | undefined, up: boolean): Recalled | undefined {
  const shown = box.text && last?.text === box.text ? last : undefined;
  if (box.text ? !shown || !leavesText(box.text, box.from, box.to, up) : !up) return undefined;
  const at = (shown?.at ?? past.length) + (up ? -1 : 1);
  return at < 0 ? undefined : { at, text: past[at] ?? "" };
}
