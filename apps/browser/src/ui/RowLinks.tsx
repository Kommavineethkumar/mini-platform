// What links to this page (Labs, docs/design/page-links.md) in the Browser's own lists of pages, History and Bookmarks: a faint count on
// the rows that have one, the same list from a row's menu, and pages found by the title of a thing that links to them.
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { Icon, MenuItem } from "@mini/kit";
import { countLabel, countSentence, linkedByName, linkedIn, linksOf, linksOfRows, type LinkedByName } from "../core/pageLinks";
import { pageLinksBeside } from "../pageLinks";
import { Found } from "./common";
import { lazyModule } from "./lazy";

const LazyPageLinksPanel = lazyModule(() => import("./PageLinks").then((m) => m.PageLinksPanel));

/** The tab the list is shown in: a private tab and the Agent's show nothing of this. */
type Viewer = { private?: boolean; agent?: boolean } | null | undefined;
type Row = { url: string };

/** The thing named by the words in the search field that links to a row's page, or null when they name none. */
export function useLinkedByName(viewer: Viewer, q: string): LinkedByName | null {
  const index = pageLinksBeside(viewer);
  return useMemo(() => index && q.trim() ? linkedByName(index, q) : null, [index, q]);
}

/** `rows` are the ones drawn: nothing is looked up for the others. */
export function useRowLinks(viewer: Viewer, rows: readonly Row[], named: LinkedByName | null, words: readonly string[]) {
  const index = pageLinksBeside(viewer);
  const linked = useMemo(() => index && linksOfRows(index, rows), [index, rows]);
  const [open, setOpen] = useState<{ url: string; x: number; y: number } | null>(null);
  const groups = open && index ? linksOf(index, open.url) : [];
  return {
    /** Words in the row, not a button: the row's menu opens the list, so a long page gets no more stops for the keyboard. */
    note(row: Row): ComponentChildren {
      const links = linked?.get(row.url);
      if (!links) return null;
      const by = named?.(row);
      return <span class="hist-linked" title={by ? linkedIn(by) : countSentence(links)}><Icon name="link" size={12} /><span dir="auto">{by ? <Found text={by.title} words={words} /> : countLabel(links)}</span></span>;
    },
    /** The row menu's way to the list, which opens where the menu was. `pick` closes the menu first. */
    menuItem(row: Row, menu: { at: { x: number; y: number } | null; pick(act: () => unknown): () => void }): ComponentChildren {
      const at = menu.at;
      return at && linked?.has(row.url) && <MenuItem icon="link" onClick={menu.pick(() => setOpen({ url: row.url, x: at.x, y: at.y }))}>Links to this page</MenuItem>;
    },
    panel: open && groups.length > 0 && <LazyPageLinksPanel key={open.url} groups={groups} x={open.x} y={open.y} onClose={() => setOpen(null)} />,
  };
}
