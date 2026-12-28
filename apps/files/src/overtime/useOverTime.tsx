// How the space changed (Labs, `labsOverTime`): the way in, for the start page, "What takes up space" and Files' More menu, and the sheet.
// With the switch off none of these is there, and nothing is kept (keep.ts).
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { countFor } from "../start/useStart";
import { OVER_KEY } from "./keep";
import type { OverHost } from "./OverSheet";

const OverSheet = lazyPanel<OverHost>(() => import("./OverSheet").then((m) => m.OverSheet));

export function useOverTime(needs: { workspace: string | undefined; hasFolder: boolean; guard: (action: () => void) => void; show: (path: string, kind: "dir" | "file") => void }): { open?: () => void; rows: MoreRow[]; layer: ComponentChildren } {
  const on = useLabSwitch(OVER_KEY) && needs.hasFolder && labSwitchOn(OVER_KEY);
  const visit = useRef({ workspace: needs.workspace, on });
  if (visit.current.workspace !== needs.workspace || visit.current.on !== on) visit.current = { workspace: needs.workspace, on };
  const owner = visit.current;
  const latest = useRef(needs);
  latest.current = needs;
  const [open, setOpen] = useState<{ workspace: string | undefined; owner: object }>();
  const opened = useRef<typeof open>();
  const [, repaint] = useState(0);
  useLayoutEffect(() => {
    let workspace = mini.context?.workspace;
    const retire = () => {
      visit.current = { ...visit.current };
      opened.current = undefined;
      setOpen(undefined);
      repaint(n => n + 1);
    };
    const offContext = mini.on("context", () => {
      if (workspace !== mini.context?.workspace) { workspace = mini.context?.workspace; retire(); }
    });
    const offSettings = mini.on("settings", settings => { if (!labSwitchOn(OVER_KEY, settings as Record<string, unknown>)) retire(); });
    return () => { visit.current = { ...visit.current }; opened.current = undefined; offContext(); offSettings(); };
  }, []);
  const current = () => owner.on && visit.current === owner && labSwitchOn(OVER_KEY) &&
    latest.current.hasFolder && latest.current.workspace === owner.workspace && mini.context?.workspace === owner.workspace;
  const mine = current() && open?.owner === owner && opened.current === open ? open : undefined;
  useEffect(() => {
    if (open && !mine && opened.current === open) { opened.current = undefined; setOpen(undefined); }
  }, [open, mine]);
  if (!current()) return { rows: [], layer: null };
  const show = () => {
    if (!current()) return;
    const next = { workspace: owner.workspace, owner };
    opened.current = next; setOpen(next);
  };
  const stillOpen = () => current() && !!mine && opened.current === mine;
  const close = () => { if (stillOpen()) { opened.current = undefined; setOpen(undefined); } };
  return {
    open: show,
    rows: [{ key: "overtime", label: "How the space changed", icon: "history", onSelect: show }],
    layer: mine && <OverSheet workspace={mine.workspace} count={countFor(mine.workspace)} onClose={close} open={(path, kind) => {
      if (!stillOpen()) return;
      latest.current.guard(() => { if (stillOpen()) { close(); latest.current.show(path, kind); } });
    }} />,
  };
}
