// Make a PDF smaller (Labs): how much of each picture is given up. Every picture brings the ways it can be written, each with
// its real weight and with what it costs to the eye; this picks one for each, so the whole stays under a size and as little
// as possible is lost. Pure.

export interface Way { size: number; loss: number }
export interface Choice { /** The picture as it is, first; then lighter and lighter. */ ways: readonly Way[]; /** How much of a page it takes, 0 to 1: what is lost there counts for as much. */ cover: number }

const matter = (cover: number): number => 0.15 + Math.min(1, cover);

/** The lightest way that loses no more than `most`, for each. */
export const upTo = (choices: readonly Choice[], most: number): number[] => choices.map(({ ways }) => {
  let best = 0;
  for (const [i, way] of ways.entries()) if (way.loss <= most && way.size < ways[best].size) best = i;
  return best;
});
/** The lightest there is, for each. */
export const lightest = (choices: readonly Choice[]): number[] => upTo(choices, Infinity);
export const sizeOf = (choices: readonly Choice[], picks: readonly number[]): number => choices.reduce((sum, { ways }, i) => sum + ways[picks[i]].size, 0);
/** What is lost at the worst place. */
export const worstOf = (choices: readonly Choice[], picks: readonly number[]): number => choices.reduce((worst, { ways }, i) => Math.max(worst, ways[picks[i]].loss), 0);

/**
 * One way for each picture, all of them together in `room` bytes. Each step gives up what saves the most for what it costs;
 * at the end what room is left goes back to where it does the most good. Nothing when even the lightest are too heavy.
 */
export function fitted(choices: readonly Choice[], room: number): number[] | undefined {
  // Written better with nothing lost comes first, and is never taken back.
  const picks = upTo(choices, 0), start = [...picks];
  let size = sizeOf(choices, picks);
  while (size > room) {
    let best: { i: number; way: number; gain: number } | undefined;
    for (const [i, { ways, cover }] of choices.entries()) {
      const now = ways[picks[i]];
      // Not only the next one down: a way that saves little for its loss is stepped over.
      for (let way = picks[i] + 1; way < ways.length; way++) {
        const saved = now.size - ways[way].size;
        if (saved <= 0) continue;
        const gain = saved / Math.max(0.01, (cost(ways[way].loss) - cost(now.loss)) * matter(cover));
        if (!best || gain > best.gain) best = { i, way, gain };
      }
    }
    if (!best) return undefined;
    size += choices[best.i].ways[best.way].size - choices[best.i].ways[picks[best.i]].size;
    picks[best.i] = best.way;
  }
  for (;;) {
    let best: { i: number; way: number; gain: number } | undefined;
    for (const [i, { ways, cover }] of choices.entries()) for (let way = start[i]; way < picks[i]; way++) {
      const more = ways[way].size - ways[picks[i]].size, gain = (cost(ways[picks[i]].loss) - cost(ways[way].loss)) * matter(cover);
      if (size + more <= room && (!best || gain > best.gain)) best = { i, way, gain };
    }
    if (!best) return picks;
    size += choices[best.i].ways[best.way].size - choices[best.i].ways[picks[best.i]].size;
    picks[best.i] = best.way;
  }
}
/** The worse it gets the more a further step costs, so one page is never spoiled to spare the others. */
const cost = (loss: number): number => loss ** 1.6;
