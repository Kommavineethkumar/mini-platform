// The menu on a tab-group header (right-click, Menu key or Shift+F10 on the folder row, a stack's pile row or a thread card).
// A header has no entry of its own, so each row borrows the first live member tab that already offers the action: the Browser
// still decides what may be done, and works out the tabs when the press arrives. Rows the Browser does not offer are left out.
import type { SbEntry } from "./sidebarModel";
import { BROWSER_APP } from "./labs";
import { isPrivate } from "./rooms";
import { GROUP_RENAME_ACTION, canRenameGroup } from "./renameTab";

/** The Browser's actions, as it names them (apps/browser/src/core/sidebar.ts, core/tabLinks.ts). */
export const CLOSE_GROUP_ACTION = "closeGroup";
export const COPY_LINKS_GROUP_ACTION = "copyLinks:group";
export const UNGROUP_ACTION = "ungroup";
export const READ_GROUP_LATER_ACTION = "readGroupLater";
export const BOARD_GROUP_ACTION = "board:group";
/** "Share group with the team…" or "Share 2 more with the team…": the Browser words it, and shows what would go before anything does. */
export const SHARE_GROUP_ACTION = "shareGroup";
/** "Open at a set time…": the Browser asks when the group's pages should open by themselves. */
export const PAGE_SET_ACTION = "pageSet";
/** Compare pages (the Browser's lab): on each tab it can compare, sent with the `ids` of all that are meant. */
export const COMPARE_ACTION = "comparePages";

/** Open links together (Labs): the way back to what the group's links came from. The Browser gives the row's words ("Back to Trip plan").
 *  A tab's own menu shows it too: the sidebar's Tabs list has no group headers. */
export const GROUP_BACK_ACTION = "groupBack";

/** Actions only a group's header menu shows (and the menu of picked tabs): a tab's own menu leaves them out. */
export const GROUP_MENU_HEADER_ONLY: readonly string[] = [UNGROUP_ACTION, READ_GROUP_LATER_ACTION, BOARD_GROUP_ACTION, PAGE_SET_ACTION, COMPARE_ACTION];
/** The ones of these tabs the Browser can set side by side; none unless there are two or more. */
export const comparable = (rows: readonly SbEntry[]): SbEntry[] => { const some = rows.filter((e) => ownWebTab(e) && e.actions?.some((a) => a.id === COMPARE_ACTION)); return some.length >= 2 ? some : []; };

export type GroupMenuKind = "back" | "rename" | "fold" | "copy" | "later" | "time" | "board" | "compare" | "share" | "ungroup" | "close";

export interface GroupMenuItem {
  kind: GroupMenuKind;
  label: string;
  /** The member tab the press goes through (for the fold, any member: the fold is the shell's own). */
  entry: SbEntry;
  /** With `compare`: the tabs it is about. */
  rows?: SbEntry[];
  /** The Browser action to send; the rename opens the dialog and the fold is the shell's own. */
  action?: string;
  danger?: boolean;
}

export interface GroupMenuRows {
  groupId: string;
  title: string;
  /** Rows in order; a separator is drawn before each item whose `sep` is true. */
  items: (GroupMenuItem & { sep: boolean })[];
}

export interface GroupMenuOpts {
  /** The shell's own fold of this group (Browser layout only): its key and whether it is open now. Piles are picked, not folded. */
  fold?: { key: string; open: boolean };
}

const ownWebTab = (e: SbEntry) => e.kind === "tab" && e.appId === BROWSER_APP && !isPrivate(e) && !e.state?.agent;
const ownTab = (e: SbEntry) => ownWebTab(e) && !!e.group;
const offering = (rows: readonly SbEntry[], id: string) => rows.find((e) => ownTab(e) && e.actions?.some((a) => a.id === id));

/**
 * The rows of a group header's menu, or null when the Browser offers nothing for it (no live member tab of that group, or a
 * group of other apps' items). Members of other groups in `rows` are ignored.
 */
export function groupMenuOf(rows: readonly SbEntry[], opts: GroupMenuOpts = {}): GroupMenuRows | null {
  const first = rows.find((e) => ownTab(e));
  const groupId = first?.group?.id;
  if (!first || !groupId) return null;
  const members = rows.filter((e) => e.group?.id === groupId);
  const rename = members.find((e) => canRenameGroup(e));
  const copy = offering(members, COPY_LINKS_GROUP_ACTION);
  const later = offering(members, READ_GROUP_LATER_ACTION);
  const time = offering(members, PAGE_SET_ACTION);
  const board = offering(members, BOARD_GROUP_ACTION);
  const share = offering(members, SHARE_GROUP_ACTION);
  const shareLabel = share?.actions?.find((a) => a.id === SHARE_GROUP_ACTION)?.label;
  const ungroup = offering(members, UNGROUP_ACTION);
  const close = offering(members, CLOSE_GROUP_ACTION);
  const items: GroupMenuRows["items"] = [];
  const add = (item: GroupMenuItem | null, sep: boolean) => { if (item) items.push({ ...item, sep: sep && items.length > 0 }); };
  const back = offering(members, GROUP_BACK_ACTION), backWords = back?.actions?.find((a) => a.id === GROUP_BACK_ACTION)?.label;
  add(back && backWords ? { kind: "back", label: backWords, entry: back, action: GROUP_BACK_ACTION } : null, false);
  add(rename ? { kind: "rename", label: "Rename group…", entry: rename, action: GROUP_RENAME_ACTION } : null, !!backWords);
  add(opts.fold ? { kind: "fold", label: opts.fold.open ? "Collapse" : "Expand", entry: first } : null, false);
  add(copy ? { kind: "copy", label: "Copy links", entry: copy, action: COPY_LINKS_GROUP_ACTION } : null, true);
  add(later ? { kind: "later", label: "Read this group later", entry: later, action: READ_GROUP_LATER_ACTION } : null, !copy);
  add(time ? { kind: "time", label: "Open at a set time…", entry: time, action: PAGE_SET_ACTION } : null, !copy && !later);
  add(board ? { kind: "board", label: "Put on a board", entry: board, action: BOARD_GROUP_ACTION } : null, !copy && !later && !time);
  const same = comparable(members), one = same[0];
  add(one ? { kind: "compare", label: "Compare these pages", entry: one, action: COMPARE_ACTION, rows: same } : null, !copy && !later && !time && !board);
  add(share && shareLabel ? { kind: "share", label: shareLabel, entry: share, action: SHARE_GROUP_ACTION } : null, !copy && !later && !time && !board && !one);
  add(ungroup ? { kind: "ungroup", label: "Ungroup", entry: ungroup, action: UNGROUP_ACTION } : null, !copy && !later && !time && !board && !one && !share);
  add(close ? { kind: "close", label: "Close group", entry: close, action: CLOSE_GROUP_ACTION, danger: true } : null, true);
  if (!items.length) return null;
  return { groupId, title: first.group?.title ?? "", items };
}
