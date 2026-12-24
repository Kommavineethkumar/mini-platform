// Where an open tab stands in the launcher's list. The list is grouped by kind, and tabs are one of the last kinds, so a tab
// named by what was typed would stand under every command that matches a little. Pure.
import { titleMatch } from "../../state/rank";
import type { PaletteGroup } from "../palette/bar";

export const OPEN_TABS_GROUP_KEY = "tabs:named";
const FIRST: ReadonlySet<string> = new Set(["calc", "quicklink"]);

/**
 * The tabs whose title is named by `query`, best first, lead the list after the calculation and quicklinks. A first row that
 * the query names at least as well (or `named`: a command, page or app picked for it) keeps its place, and they follow it. So
 * does any first row when the words are only somewhere inside the tab's title.
 */
export function liftOpenTabs(groups: PaletteGroup[], query: string, named = false): PaletteGroup[] {
  const tabs = groups.filter((g) => g.kind === "tab").flatMap((g) => g.items).map((item) => ({ item, n: titleMatch(query, item.title) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  if (!tabs.length) return groups;
  const up = new Set(tabs.map((x) => x.item));
  const rest = groups.map((g) => (g.kind === "tab" ? { ...g, items: g.items.filter((i) => !up.has(i)) } : g)).filter((g) => g.items.length);
  const lifted: PaletteGroup = { kind: "tab", key: OPEN_TABS_GROUP_KEY, title: "Open tabs", items: tabs.map((x) => x.item) };
  const at = rest.findIndex((g) => !FIRST.has(g.kind));
  const head = rest[at];
  if (!head) return [...rest, lifted];
  const [first, ...others] = head.items;
  const best = tabs[0]!.n;
  if (best > 1 && Math.max(titleMatch(query, first!.title), named ? 2 : 0) < best) return [...rest.slice(0, at), lifted, ...rest.slice(at)];
  const more: PaletteGroup[] = others.length ? [{ ...head, key: `${head.key ?? head.kind}:more`, items: others }] : [];
  return [...rest.slice(0, at), { ...head, items: [first!] }, lifted, ...more, ...rest.slice(at + 1)];
}
