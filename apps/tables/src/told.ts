// Which of the team's tables Mini shows teammates as open here, and the words for a change to it. They read those under "What
// changed". The words say what was done, never what a cell says. A table of the person's own disk is never named.
import { mini } from "@mini/sdk";
import { useEffect } from "preact/hooks";

/** While a page shows one of the team's tables. "Linked items" on it are this person's alone, so they can be there for one who may only look. */
export function useOnShow(key: string, title: string): void {
  useEffect(() => { mini.shared?.show({ key, title }); mini.shared?.linkable?.({ key, title }); return () => { mini.shared?.show(null); mini.shared?.linkable?.(null); }; }, [key, title]);
}
/** After a change by hand got to the team. `item`: when it is about a table that is not on screen. */
export const told = (words: string, item?: { key: string; title: string }): void => { mini.shared?.did?.(words, item); };
