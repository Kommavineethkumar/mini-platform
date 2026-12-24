/** Arrow keys, Home and End along a column of buttons that is one stop for the keyboard. The place that has it now, or null. */
export function stepped(e: KeyboardEvent, root: ParentNode | null, each: string): number | null {
  const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
  if (step === undefined || !root) return null;
  e.preventDefault();
  const all = [...root.querySelectorAll<HTMLElement>(each)], next = Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement as HTMLElement) + step));
  all[next]?.focus();
  return next;
}
