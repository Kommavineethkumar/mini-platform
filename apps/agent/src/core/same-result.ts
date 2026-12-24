// The same call answered again: what the model has already is not sent a second time (word for word: `sameResultNote` in
// ./output-spill.ts). This is the other half: a page or a list where a line or two changed since.

/** From how long a result is worth comparing, against the words that say what changed. */
const NEARLY_FROM = 2_400;
/** The most of the result that what changed may take. */
const NEARLY_SHARE = 0.25;

/** A web page's result is JSON, where the line ends of its text are escaped. */
const linesOf = (s: string) => s.split(/\n|\\n/);

export interface Changed { now: string[]; before: string[]; of: number }

/**
 * The lines that differ between two results of one call, or undefined when they differ by more than that. The rest is
 * then line for line, and in order, what the first one said.
 */
export function linesChanged(before: string, after: string): Changed | undefined {
  if (after.length < NEARLY_FROM || before === after) return undefined;
  const a = linesOf(before), b = linesOf(after);
  if (b.length < 8) return undefined;
  const count = new Map<string, number>();
  for (const l of a) count.set(l, (count.get(l) ?? 0) + 1);
  const take = (lines: string[], left: Map<string, number>) => {
    const kept: string[] = [], other: string[] = [];
    for (const l of lines) {
      const c = left.get(l) ?? 0;
      if (c > 0) { left.set(l, c - 1); kept.push(l); } else other.push(l);
    }
    return { kept, other };
  };
  const now = take(b, count);
  const back = new Map<string, number>();
  for (const l of now.kept) back.set(l, (back.get(l) ?? 0) + 1);
  const was = take(a, back);
  // Lines that only changed places are a change too.
  if (now.kept.length !== was.kept.length || now.kept.some((l, i) => l !== was.kept[i])) return undefined;
  if ([...now.other, ...was.other].reduce((s, l) => s + l.length + 4, 0) > after.length * NEARLY_SHARE) return undefined;
  return { now: now.other, before: was.other, of: b.length };
}

/** The changed lines, as they are shown (from a page: inside its fence). As it is now comes first: that is what was asked. */
export const changedLines = (c: Changed): string => [...c.now.map((l) => `+ ${l}`), ...c.before.map((l) => `- ${l}`)].join("\n");

/** Mini's own words ahead of them. */
export function nearlySameNote(tool: string, input: unknown, c: Changed): string {
  const args = JSON.stringify(input ?? {});
  return `Nearly the same as your earlier call ${tool}(${args.length > 200 ? `${args.slice(0, 200)}…` : args}), whose result is above in this conversation. Of its ${c.of.toLocaleString("en-US")} lines only these changed ("+" as it is now, "-" as it was before); every other line is as before:`;
}
