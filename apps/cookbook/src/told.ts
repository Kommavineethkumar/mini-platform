// What of the team's Mini shows teammates as on screen here, and the words for a change to it. They read those under "What
// changed". The words say what was done, never the name of a dish or a thing to buy, or who else it is about.
import { mini } from "@mini/sdk";
import { useEffect } from "preact/hooks";

let onShow: string | null = null;
const show = (item: { key: string; title: string } | null): void => { onShow = item?.key ?? null; mini.shared?.show(item); };

/** While a page shows something of the team's. A null title: it is not there, or not the team's. */
export function useOnShow(key: string, title: string | null | undefined): void {
  useEffect(() => { show(title ? { key, title } : null); return () => show(null); }, [key, title]);
}
/** After a change by hand was saved, the words by what may be on screen. Mini puts them with what is, so other changes are left out. */
export function told(words: Record<string, string>): void {
  const mine = onShow ? words[onShow] : undefined;
  if (mine) mini.shared?.did?.(mine);
}
