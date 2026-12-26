// Which setup fits a task from the Board. A rule and not a model: free, the same each time, and words that somebody else put into a
// task can at most pick another of the person's own setups, which grants nothing. With no clear winner it picks none. Pure.
import type { Setup } from "../setups";
import type { Kept } from "./types";

export interface TaskWords { title: string; labels?: readonly string[]; notes?: string }
export interface Picked { setup: Setup; why: string }

const TITLE = 3, LABEL = 4, NOTES = 1;
/** One word in the title is enough; one word in long notes is not. */
const ENOUGH = 3;

const norm = (s: string): string => ` ${s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** A word of a setup stands in a text, whole; "slow" also finds "slower" and "slows". */
const has = (text: string, word: string): boolean => {
  const w = norm(word).trim();
  return w.length > 2 && new RegExp(String.raw` ${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:s|er|ly|ing|ness)? `, "u").test(text);
};

export function pickSetup(task: TaskWords, setups: readonly Setup[], used: (id: string) => boolean): Picked | undefined {
  const mine = setups.filter((s) => s.work && used(s.id)), labels = (task.labels ?? []).map(norm), title = norm(task.title), notes = norm((task.notes ?? "").slice(0, 4000));
  // A label with a setup's name is the person's order.
  const named = mine.filter((s) => labels.includes(norm(s.name)));
  if (named.length === 1) return { setup: named[0]!, why: `the label is ${named[0]!.name}` };
  const scored = mine.map((setup) => {
    let score = 0, word = "", where = "";
    for (const f of setup.work!.spec.fits) {
      const hit: [number, string] | undefined = labels.some((l) => has(l, f)) ? [LABEL, "a label"] : has(title, f) ? [TITLE, "the title"] : has(notes, f) ? [NOTES, "the notes"] : undefined;
      if (!hit) continue;
      if (hit[0] > score || !word) { word = f; where = hit[1]; }
      score += hit[0];
    }
    return { setup, score, why: `${where} says “${word}”` };
  }).sort((a, b) => b.score - a.score);
  const [first, second] = scored;
  if (!first || first.score < ENOUGH || (second && second.score >= first.score)) return undefined;
  return { setup: first.setup, why: first.why };
}

/** A setup counts as the person's when they made it, or have used it. */
export const isMine = (s: Pick<Setup, "work">, kept: Pick<Kept, "used"> | undefined): boolean => !s.work?.own || (kept?.used ?? 0) > 0;
