// How the space changed (Labs, `labsOverTime`): the way in, for the start page, "What takes up space" and Files' More menu, and the sheet.
// With the switch off none of these is there, and nothing is kept (keep.ts).
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { countFor } from "../start/useStart";
import { OVER_KEY } from "./keep";
import type { OverHost } from "./OverSheet";

const OverSheet = lazyPanel<OverHost>(() => import("./OverSheet").then((m) => m.OverSheet));

export function useOverTime(needs: { workspace: string | undefined; hasFolder: boolean; guard: (action: () => void) => void; show: (path: string, kind: "dir" | "file") => void }): { open?: () => void; rows: MoreRow[]; layer: ComponentChildren } {
  const on = useLabSwitch(OVER_KEY) && needs.hasFolder, [open, setOpen] = useState<{ workspace: string | undefined }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: [], layer: null };
  const show = () => setOpen({ workspace: needs.workspace });
  return {
    open: show,
    rows: [{ key: "overtime", label: "How the space changed", icon: "history", onSelect: show }],
    layer: mine && <OverSheet workspace={mine.workspace} count={countFor(mine.workspace)} onClose={() => setOpen(undefined)} open={(path, kind) => needs.guard(() => { setOpen(undefined); needs.show(path, kind); })} />,
  };
}
