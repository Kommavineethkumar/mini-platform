// Start a folder the way you always do (Labs, `labsFolderSetup`): App hands this what is open and the guards it keeps; it answers with
// the rows for the menus, the + button's menu and the sheets. With the switch off none of it exists and nothing is read.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { IconButton, Popover } from "@mini/kit";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import { MenuGroups, type MoreRow } from "../MoreMenu";
import type { Jobs } from "../pick/useJobs";
import type { Layout } from "./model";
import { LAYOUTS_KEY, startMake } from "./start";

const KeepSheet = lazyPanel(() => import("./KeepSheet").then((m) => m.KeepSheet));
const NewSheet = lazyPanel(() => import("./NewSheet").then((m) => m.NewSheet));

export interface LayoutNeeds {
  folder: string;
  workspace: string | undefined;
  /** The one job over many items that Files runs at a time, with its progress and its Undo. */
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  show: (folder: string) => void;
  newFile: () => void;
  newFolder: () => void;
}
export interface Layouts {
  /** The folder's More. */
  rows: MoreRow[];
  /** A folder's own menu in the list. */
  rowsFor: (entry: { path: string; kind: string }) => MoreRow[];
  /** The + button with a menu, in place of the one that only makes a file. */
  plus: ComponentChildren;
  layer: ComponentChildren;
}
type Open = { what: "new"; folder: string } | { what: "keep"; folder: string; change?: string };

const WIDTH = 232;
function Plus({ rows }: { rows: MoreRow[] }) {
  const [at, setAt] = useState<{ x: number; y: number }>();
  const trigger = useRef<HTMLElement>();
  const close = () => { setAt(undefined); if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true }); };
  return <>
    <IconButton icon="plus" label="New" haspopup="menu" expanded={!!at} onClick={(e) => {
      trigger.current = e.currentTarget as HTMLElement;
      if (at) { close(); return; }
      const box = trigger.current.getBoundingClientRect();
      setAt({ x: Math.max(0, box.right - WIDTH), y: box.bottom + 4 });
    }} />
    {at && <Popover x={at.x} y={at.y} width={WIDTH} role="menu" label="New" onClose={close}><MenuGroups groups={[rows]} close={close} /></Popover>}
  </>;
}

export function useLayouts(needs: LayoutNeeds): Layouts {
  const on = useLabSwitch(LAYOUTS_KEY), { folder, workspace, jobs } = needs;
  const [open, setOpen] = useState<Open & { workspace: string | undefined }>();
  const mine = on && open && open.workspace === workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: [], rowsFor: () => [], plus: null, layer: null };
  const close = () => setOpen(undefined), show = (what: Open) => setOpen({ ...what, workspace });
  const start: MoreRow = { key: "layout-new", label: "New from a layout…", icon: "copy", disabled: !!jobs.running, onSelect: () => show({ what: "new", folder }) };
  const keep = (path: string): MoreRow => ({ key: "layout-keep", label: "Keep this layout…", icon: "bookmark", onSelect: () => show({ what: "keep", folder: path }) });
  return {
    rows: [start, ...(folder ? [keep(folder)] : [])],
    rowsFor: (entry) => entry.kind === "dir" ? [keep(entry.path)] : [],
    plus: <Plus rows={[{ key: "file", label: "New file", icon: "file", onSelect: needs.newFile }, { key: "folder", label: "New folder", icon: "folder", onSelect: needs.newFolder }, start]} />,
    layer: mine && (mine.what === "keep"
      ? <KeepSheet key={`${mine.folder} ${mine.change ?? ""}`} folder={mine.folder} workspace={workspace} change={mine.change} onClose={close} onKept={(layout, changed) => {
        close();
        mini.ui.toast(changed ? `Changed the layout “${layout.name}”` : `Kept the layout “${layout.name}”. Use it with New from a layout.`);
      }} />
      : <NewSheet key={mine.folder} folder={mine.folder} workspace={workspace} onClose={close}
        onMake={(order) => {
          if (jobs.running || !needs.available()) return "Files is busy with another change. Try again in a moment.";
          close();
          startMake(jobs, order, workspace, needs.show);
          return undefined;
        }}
        onChange={async (layout: Layout) => {
          const { isFolder } = await import("./disk");
          if (!layout.from || !await isFolder(layout.from)) return `${layout.from ? `“${layout.from}” is no longer there` : "This layout has no folder of its own"}. Open a folder that is set up the way you want, choose “Keep this layout…”, and pick “${layout.name}” under Keep it as.`;
          show({ what: "keep", folder: layout.from, change: layout.id });
          return undefined;
        }} />),
  };
}
