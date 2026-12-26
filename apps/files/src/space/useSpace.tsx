// What takes up space (Labs, `labsSpace`): one row in Files' More menu and the sheet it opens. With the switch off neither exists.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { COPIES_KEY } from "../copies/useCopies";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { SpaceSheet } from "./SpaceSheet";

export const SPACE_KEY = "labsSpace";

export interface SpaceNeeds {
  folder: string;
  workspace: string | undefined;
  busy: boolean;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>, onError: (words: string) => void) => Promise<void>;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
  /** Show this item in Files' own list and preview. */
  show: (path: string, kind: "dir" | "file") => void;
  /** The view moves off an item that went to Trash. */
  gone: (path: string) => void;
  /** Read the folder on screen again. */
  refresh: () => void;
  /** Go through the copies in this folder, while Labs' Clear out copies is on. */
  copies: (folder: string) => void;
  /** How the space changed (Labs: overtime/). */
  overTime?: () => void;
}

export function useSpace(needs: SpaceNeeds): { rows: MoreRow[]; layer: ComponentChildren } {
  const on = useLabSwitch(SPACE_KEY), clears = useLabSwitch(COPIES_KEY);
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined }>();
  const mine = on && open && open.workspace === needs.workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: [], layer: null };
  return {
    rows: [{ key: "space", label: "What takes up space", icon: "chart", onSelect: () => setOpen({ folder: needs.folder, workspace: needs.workspace }) }],
    layer: mine && <SpaceSheet folder={mine.folder} onClose={() => setOpen(undefined)} host={{
      busy: needs.busy,
      overTime: needs.overTime && (() => { setOpen(undefined); needs.overTime?.(); }),
      copies: clears ? (folder) => { setOpen(undefined); needs.copies(folder); } : undefined,
      open: (path, kind) => needs.guard(() => { setOpen(undefined); needs.show(path, kind); }),
      trash: (path, done, failed) => {
        if (!needs.available()) { failed("Files is busy with another change. Try again in a moment."); return; }
        const go = () => void needs.run(async (current) => {
          const out = await api.trashItem(path);
          if (!current()) return;
          if (out?.item?.from !== path || typeof out.item.id !== "string" || !out.item.id) throw new Error("Files could not confirm the move to Trash. Open Trash to check before trying again.");
          needs.gone(path);
          done(out.item.id);
        }, failed);
        // Unsaved edits to it are never dropped silently.
        if (needs.holdsDraft(path)) needs.guard(go); else go();
      },
      restore: (id, path, done, failed) => {
        if (!needs.available()) { failed("Files is busy with another change. Try again in a moment."); return; }
        void needs.run(async (current) => {
          const out = await api.restoreTrash(id);
          if (!current()) return;
          if (typeof out?.path !== "string" || !out.path || out.from !== path) throw new Error("Files could not confirm this was put back. Open Trash to check.");
          needs.refresh();
          done(out.path);
        }, failed);
      },
    }} />,
  };
}
