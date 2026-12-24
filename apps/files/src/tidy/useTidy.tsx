// Tidy a folder (Labs, `labsTidy`): one row in Files' More menu, a quiet line under a folder with enough loose files, and the
// sheet both open. With the switch off neither shows; a link from another app (link.ts) opens the sheet all the same.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import type { Jobs } from "../pick/useJobs";
import { lastTidy, runTidy, undoTidy, type TidyDisk } from "./run";
import { plural, worthTidying, type Entry } from "./plan";
import { TidySheet } from "./TidySheet";
import { useWeekly, type WeeklySend } from "./weekly";

export const TIDY_KEY = "labsTidy";

export interface TidyNeeds {
  folder: string;
  /** What is in it, as listed. */
  entries: readonly Entry[];
  workspace: string | undefined;
  /** The one job over many items that Files runs at a time, with its progress and its Undo under the list. */
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
  /** Mini's "send to an app", for the weekly offer. */
  send: WeeklySend;
  /** The list, where the keyboard goes when the offer is put away. */
  list: () => HTMLElement | null;
}

export const disk: TidyDisk = {
  move: api.tidyMove, back: api.tidyBack,
  names: async (folder) => {
    const reply = await api.list(folder, true);
    if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
    return reply.entries.map((entry) => entry.name);
  },
};

const BUSY = "Files is busy with another change. Try again in a moment.";

export interface Tidy {
  rows: MoreRow[];
  layer: ComponentChildren;
  /** The quiet line under a folder: that it has enough loose files, or that it can be tidied every week. Or nothing. */
  offer: ComponentChildren;
  /** Another app asked for this folder's sheet, and the folder is on screen now. */
  openFor: (folder: string) => void;
}

export function useTidy(needs: TidyNeeds): Tidy {
  const on = useLabSwitch(TIDY_KEY);
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined; asked?: boolean }>();
  const workspace = useRef(needs.workspace);
  workspace.current = needs.workspace;
  const loose = useMemo(() => on ? worthTidying(needs.entries) : 0, [on, needs.entries]);
  // The sheet speaks of one folder: another one on screen, or another workspace, closes it.
  const mine = open && (on || open.asked) && open.workspace === needs.workspace && open.folder === needs.folder ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  const show = () => setOpen({ folder: needs.folder, workspace: needs.workspace });
  const busy = !!needs.jobs.running;
  const weekly = useWeekly(needs);
  return {
    openFor: (folder) => setOpen({ folder, workspace: workspace.current, asked: true }),
    rows: on ? [{ key: "tidy", label: "Tidy this folder…", icon: "layers", disabled: busy, onSelect: show }] : [],
    offer: weekly.line ?? (loose > 0 && !busy && !needs.jobs.ended && <p class="tidy-offer">{plural(loose, "file")} here can go into folders. <Button size="sm" kind="ghost" onClick={show}>Tidy…</Button></p>),
    layer: mine && <TidySheet folder={mine.folder} onClose={() => setOpen(undefined)} last={() => lastTidy(mine.folder, { list: (prefix) => mini.kv.list(prefix, mine.workspace), get: (key) => mini.kv.get(key, mine.workspace) })}
      onBack={(it) => {
        if (!needs.available()) return BUSY;
        const go = () => needs.jobs.start({ owner: on ? TIDY_KEY : "", kind: "move", doing: "Putting back", total: it.count, run: (watch) => undoTidy(it.id, it.count, disk, watch), back: async (job) => job });
        setOpen(undefined);
        if (needs.holdsDraft(mine.folder)) needs.guard(go); else go();
        return undefined;
      }}
      onTidy={(moves, how) => {
        if (!needs.available()) return BUSY;
        const go = () => needs.jobs.start({
          owner: on ? TIDY_KEY : "", kind: "move", total: moves.length,
          run: async (watch) => weekly.done(await runTidy(mine.folder, moves, disk, watch), mine.folder, how),
          back: (job, watch) => undoTidy(job.tidy ?? "", job.done.length, disk, watch, job.done.map((file) => file.to)),
        });
        setOpen(undefined);
        // Unsaved edits are asked about before their file is moved, as for one file.
        if (moves.some((move) => needs.holdsDraft(move.path))) needs.guard(go); else go();
        return undefined;
      }} />,
  };
}
