// Finding a row in a list that is already on screen: the Actions menu and an app's own launcher screen. As in the main list, an
// action is found by the other words people have for it ("delete" for "Move to Trash"), and one slip in a word is forgiven when
// nothing has it as typed ("calender"). Pure.
import { correctionFor } from "../../state/foundSlips";
import { actionWords } from "../../state/otherWords";
import { scoreItem, type PaletteItem } from "../../state/rank";
import { wordsIn } from "../../state/words";

export interface Findable { id: string; title: string; sub?: string; keywords?: readonly string[] }

const asItem = (f: Findable): PaletteItem => ({ id: f.id, kind: "view", title: f.title, sub: f.sub, keywords: f.keywords ? [...f.keywords] : undefined });

/** Those of each list that `q` finds, best first. The lists are read together: a slip is forgiven only when none of them has the words. */
export function findIn<T>(lists: readonly (readonly T[])[], q: string, as: (x: T) => Findable): T[][] {
  const rows = lists.map((l) => l.map((x) => ({ x, item: asItem(as(x)) })));
  const by = (words: string) => rows.map((l) => l.map(({ x, item }) => ({ x, n: scoreItem(item, words) })).filter((r) => r.n > 0).sort((a, b) => b.n - a.n).map((r) => r.x));
  const found = by(q);
  if (found.some((l) => l.length)) return found;
  // The whole list is in sight, so a keyword is as good a reading of a short word as a title is.
  const known = new Map(rows.flat().flatMap(({ item }) => [item.title, ...(item.keywords ?? [])].flatMap(wordsIn)).filter((w) => w.length > 3).map((w) => [w, 1] as const));
  const meant = correctionFor(q, known);
  return meant ? by(meant) : found;
}

/** The actions `q` finds, by their title, their own keywords and the other words for what they do. */
export const findActions = <T extends Omit<Findable, "sub">>(actions: readonly T[], q: string): T[] =>
  findIn([actions], q, (a) => ({ id: a.id, title: a.title, keywords: [...(a.keywords ?? []), ...actionWords(a.title)] }))[0] ?? [];
