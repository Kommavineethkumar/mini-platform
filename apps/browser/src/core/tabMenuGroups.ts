// The rows behind More… in a tab's menu (ui/TabStrip.tsx): what most people reach for stands by itself, and the rest waits in a few
// named groups that open in place, as in the Browser's own More menu (docs/design/browser-menus.md). Pure, so a test can pin it.
import { MENU_GROUPS } from "./toolbar";
import { ADD_PLACE, BOARD_GROUP_ACTION, BOOKMARK_TABS_GROUP, BOOKMARK_TABS_WINDOW, COMPARE_ACTION, MORE_PLACE_FORGET, MORE_PLACE_MOVED, MORE_PLACE_OPEN, MORE_PLACE_RESTORE, READ_GROUP_LATER_ACTION, REOPEN_ALL_ACTION, SHARE_GROUP_ACTION, TIDY_ACTION, UNGROUP_ACTION } from "./sidebar";
import { COPY_LINKS_GROUP, COPY_LINKS_WINDOW } from "./tabLinks";

const starts = (...heads: string[]) => (id: string) => heads.some((h) => id.startsWith(h));
const is = (...ids: string[]) => (id: string) => ids.includes(id);

const GROUPS: readonly { id: string; label: string; icon: string; has(id: string): boolean }[] = [
  { id: "t:group", label: "Tab group", icon: "folder", has: (id) => starts("group:")(id) || is(UNGROUP_ACTION, SHARE_GROUP_ACTION, READ_GROUP_LATER_ACTION, COPY_LINKS_GROUP, BOOKMARK_TABS_GROUP, BOARD_GROUP_ACTION)(id) },
  { ...MENU_GROUPS.snooze, has: starts("snooze:") },
  { id: "t:places", label: "Places on this page", icon: "pin", has: (id) => starts(MORE_PLACE_OPEN, MORE_PLACE_MOVED, MORE_PLACE_FORGET, MORE_PLACE_RESTORE)(id) || is(ADD_PLACE, "spot", "rehome", "forgetSpot")(id) },
  { ...MENU_GROUPS.tabs, has: is(COPY_LINKS_WINDOW, BOOKMARK_TABS_WINDOW, COMPARE_ACTION, REOPEN_ALL_ACTION, TIDY_ACTION) },
];

export interface TabMenuGroup<T> { id: string; label: string; icon: string; rows: T[] }

/** `rows` cut into the ones that stand by themselves, in their usual order, and the groups. A group of one row is no group. */
export function groupTabRows<T extends { id: string }>(rows: readonly T[]): { single: T[]; groups: TabMenuGroup<T>[] } {
  const groups = GROUPS.map(({ has, ...g }) => ({ ...g, rows: rows.filter((r) => has(r.id)) })).filter((g) => g.rows.length > 1);
  const grouped = new Set(groups.flatMap((g) => g.rows));
  return { single: rows.filter((r) => !grouped.has(r)), groups };
}
