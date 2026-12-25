// Where a list of dishes stood when one of them was opened, so that Back finds it again: what was searched for, the tag that was
// chosen, how many rows were drawn and how far down it was. Kept in memory only: Cookbook opens on the whole list.
import { useRef } from "preact/hooks";

export interface Look { query: string; tag: string | null; allTags: boolean; shown: number }
export const freshLook = (): Look => ({ query: "", tag: null, allTags: false, shown: 0 });

/** The rows to draw at once: as many as before while the list is the one that was left, and the usual first ones after that. */
export function useShownBefore(look: Look | undefined, key: string): number {
  const left = useRef({ key, shown: look?.shown ?? 0 });
  return left.current.key === key ? left.current.shown : 0;
}
