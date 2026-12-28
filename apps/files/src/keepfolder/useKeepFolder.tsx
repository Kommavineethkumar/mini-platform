// Keep a folder as it is now (Labs, `labsFolderCheckpoint`): one row in Files' More menu and the sheet it opens. With the switch
// off neither exists; what was kept stays on disk, hidden, and is there again when the switch is turned on.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { joinPath } from "../policy";
import type { Change } from "../undoLast";
import { inOneLine } from "./keep";
import { KeepSheet } from "../later";
import type { KeepWays } from "./KeepSheet";

export const KEEP_KEY = "labsFolderCheckpoint";

export interface KeepNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open file. */
  selection: string | null;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>, onError: (words: string) => void) => Promise<void>;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
  /** Files' own Undo, on the line that says what was done and on ⌘Z. */
  did: (change: Change, words: string) => void;
  /** These are different on disk now, and these are gone from where they were. */
  changed: (back: readonly string[], gone: readonly string[]) => void;
}

const BUSY = "Files is busy with another change. Try again in a moment.";

export function useKeepFolder(needs: KeepNeeds): { rows: MoreRow[]; layer: ComponentChildren } {
  const on = useLabSwitch(KEEP_KEY);
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined }>();
  const mine = on && open && open.workspace === needs.workspace && open.folder === needs.folder ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: [], layer: null };
  const step = <T,>(work: () => Promise<T>, done: (out: T) => void, failed: (words: string) => void) => {
    if (!needs.available()) { failed(BUSY); return; }
    void needs.run(async (current) => { const out = await work(); if (current()) done(out); }, failed);
  };
  const ways: KeepWays = {
    keep: (folder, name, done, failed) => step(() => api.keepFolder(folder, name), done, failed),
    remove: (id, done, failed) => step(() => api.deleteKept(id), () => done(), failed),
    putBack: (kept, items, done, failed) => {
      if (!needs.available()) { failed(BUSY); return; }
      const closed = items.some((item) => needs.holdsDraft(joinPath(kept.path, item.path)));
      const go = () => step(() => api.putBackKept(kept.id, items.map(({ path, change, state }) => ({ path, change, state }))), (out) => {
        if (!Array.isArray(out?.back) || !Array.isArray(out.trashed) || !Array.isArray(out.left)) throw new Error("Files could not confirm this. Compare again before you go on.");
        needs.changed(out.back, out.trashed);
        const id = out.undo?.input.id;
        if (typeof id === "string") needs.did({ kind: "putBack", id, paths: [...out.back, ...out.trashed] }, inOneLine(out));
        else if (closed) mini.ui.toast(inOneLine(out));
        // Something was left as it is: the sheet stays, names it and compares again.
        if (!out.left.length) setOpen(undefined);
        done(out);
      }, closed ? (words) => mini.ui.toastError(words) : failed);
      // Unsaved edits are asked about before their file changes, as for one file. The question needs the room the sheet has.
      if (closed) { setOpen(undefined); needs.guard(go); } else go();
    },
  };
  const file = needs.selection, draft = file !== null && needs.holdsDraft(file) && (!needs.folder || file.startsWith(`${needs.folder}/`)) ? file : undefined;
  return {
    rows: [{ key: "keep-folder", label: "Keep or put back this folder…", icon: "history", onSelect: () => setOpen({ folder: needs.folder, workspace: needs.workspace }) }],
    layer: mine && <KeepSheet key={mine.folder} folder={mine.folder} draft={draft} ways={ways} onClose={() => setOpen(undefined)} />,
  };
}
