/** biome-ignore-all lint/a11y/noStaticElementInteractions: the box around the rows only hears the arrow keys of the menu items in it */
// The More menu of an app that keeps a list of what it can do (model.ts): its first page stays short, and a row such as "This
// file…" opens the rest of its group in the same place, with a way back.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, MenuSep, Popover } from "../components";
import { formatShortcut } from "../platform";
import { type Action, type ActionGroup, menuRows } from "./model";
import "./menu.css";

const KEY = (a: Action) => (a.keys ? formatShortcut(a.keys.split(" ")[0]!) : undefined);

export function ActionMenu({ actions, groups, x, y, width, onClose, breaks = [] }: { actions: readonly Action[]; groups: readonly ActionGroup[]; x: number; y: number; width?: number; onClose: () => void; /** Groups that start after a line. */ breaks?: readonly string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const inside = useRef<HTMLDivElement>(null);
  /** The row to put the keyboard on after the page changed: the one pressed is gone. */
  const land = useRef<string | null>(null);
  const rows = menuRows(actions, groups);
  const group = rows.find((r): r is Extract<typeof r, { group: ActionGroup }> => "group" in r && r.group.id === open);
  useLayoutEffect(() => {
    if (land.current === null) return;
    const el = inside.current?.querySelector<HTMLElement>(land.current) ?? inside.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)');
    land.current = null;
    el?.focus({ preventScroll: true });
  }, [open]);
  const into = (id: string) => { land.current = `[data-row="0"] [role="menuitem"]`; setOpen(id); };
  const back = () => { land.current = `[data-group="${open}"] [role="menuitem"]`; setOpen(null); };
  const item = (a: Action) => (
    <MenuItem icon={a.icon} agent={a.agent} check={a.on} sub={a.soon && a.why ? a.why : a.sub} disabled={!!a.why} shortcut={KEY(a)} onClick={() => { onClose(); a.run?.(); }}>{a.name}</MenuItem>
  );
  let lined = 0;
  return (
    <Popover x={x} y={y} width={width} label="More" onClose={onClose}>
      <div ref={inside} class="act-menu" onKeyDown={(e) => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
        const id = (e.target as HTMLElement).closest<HTMLElement>("[data-group]")?.dataset.group;
        if (e.key === "ArrowRight" && !group && id) { e.preventDefault(); into(id); }
        else if (e.key === "ArrowLeft" && group) { e.preventDefault(); back(); }
      }}>
        {group ? <>
          <span class="act-back"><MenuItem icon="left" onClick={back}><span class="sr-only">Back to More, from </span>{group.group.name}</MenuItem></span>
          <MenuSep />
          {group.actions.map((a, i) => <div key={a.id} data-row={i}>{item(a)}</div>)}
        </> : rows.map((r) => {
          const g = "group" in r ? r.group.id : r.action.group, line = breaks.indexOf(g) + 1, sep = line > lined;
          if (sep) lined = line;
          return <div key={"group" in r ? `g:${g}` : r.action.id} data-group={"group" in r ? g : undefined}>
            {sep && <MenuSep />}
            {"group" in r ? <span class="act-more"><MenuItem icon={r.group.icon} onClick={() => into(g)}>{r.group.menu}<Icon name="right" size={12} /></MenuItem></span> : item(r.action)}
          </div>;
        })}
      </div>
    </Popover>
  );
}
