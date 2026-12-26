// The menu on a tab-group header: right-click, the Menu key or Shift+F10 on the header (the Browser layout's folder row, a stack's
// pile row, a thread card, a group's heading in Thread's Groups view). What it offers and which tab each row goes through is state/groupMenu.ts; this file only opens it
// and sends the press. Piles and cards are picked, not folded, so only the folder row and the heading pass `fold`.
import { actIcon } from "./actIcon";
import { useState } from "preact/hooks";
import { Fragment, type ComponentChildren } from "preact";
import { MenuItem, MenuSep, Popover } from "@mini/kit";
import type { SbEntry } from "../../state/sidebarModel";
import { askToRenameGroup } from "../../state/renameTab";
import { entries, toggleFold } from "../../state/sidebar";
import { groupMenuOf, type GroupMenuItem } from "../../state/groupMenu";
import { AcrossMenuItem, acrossMenuFor, refreshAcrossOnOpen } from "./AcrossMenu";
import { compareRows } from "./pickedActs";
import { runRowAction } from "./placeUndo";

export interface GroupMenuHandlers {
  onContextMenu: (ev: MouseEvent) => void;
  onKeyDown: (ev: KeyboardEvent) => void;
}

/** Send one row of the menu: the dialog, the shell's own fold, or the Browser's action through the member tab it was taken from. */
function perform(item: GroupMenuItem, fold: { key: string } | undefined) {
  if (item.kind === "rename") askToRenameGroup(item.entry);
  else if (item.kind === "fold") { if (fold) toggleFold(fold.key); }
  else if (item.rows) void compareRows(item.rows);
  else if (item.action) void runRowAction(item.entry, item.action);
}

/**
 * Wraps a group header: `children` receives the two handlers to put on the header element, and the menu opens beside it. A header the
 * Browser offers nothing for keeps the browser's own behaviour (no menu, nothing prevented).
 */
export function GroupMenuHost({ rows, fold, children }: {
  rows: readonly SbEntry[];
  fold?: { key: string; open: boolean };
  children: (h: GroupMenuHandlers) => ComponentChildren;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const menu = groupMenuOf(rows, { fold });
  const open = (ev: Event, x: number, y: number) => { if (!menu) return; ev.preventDefault(); refreshAcrossOnOpen(); setAt({ x, y }); };
  // Pages across workspaces (labs.pagesacross): every tab of the group, whichever of them this header lists.
  const across = at && menu ? acrossMenuFor(entries.value.filter((e) => e.group?.id === menu.groupId), at, true) : null;
  const handlers: GroupMenuHandlers = {
    onContextMenu: (ev) => open(ev, ev.clientX, ev.clientY),
    onKeyDown: (ev) => {
      if (ev.key !== "ContextMenu" && !(ev.key === "F10" && ev.shiftKey)) return;
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      open(ev, r.left + 16, r.bottom);
    },
  };
  const close = () => setAt(null);
  return (
    <>
      {children(handlers)}
      {at && menu && (
        <Popover x={at.x} y={at.y} width={200} onClose={close} label={`${menu.title || "Group"}, group`}>
          {menu.items.map((item) => (
            <Fragment key={item.kind}>
              {across && item.kind === "close" && <><MenuSep /><AcrossMenuItem row={across} onPick={close} /></>}
              {item.sep && <MenuSep />}
              <MenuItem icon={actIcon(item.label)} danger={item.danger} onClick={() => { close(); perform(item, fold); }}>{item.label}</MenuItem>
            </Fragment>
          ))}
          {across && !menu.items.some((item) => item.kind === "close") && <AcrossMenuItem row={across} onPick={close} />}
        </Popover>
      )}
    </>
  );
}
