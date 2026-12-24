// Names from what is inside (Labs, `labsNames`): the row in a folder's More menu and the sheet it opens. The same names are the
// fourth way in the sheet that renames picked files. With the switch off neither exists.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { runJob, undoJob } from "../pick/job";
import type { NamePlan, PickedItem } from "../pick/names";
import { RenameSheet } from "../pick/RenameSheet";
import { steps, type Jobs } from "../pick/useJobs";
import { withOldName, howOf } from "./inside";
import { pairOf } from "./style";
import { isWeak } from "./weak";

export const NAMES_KEY = "labsNames";

export interface NamesNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open folder's own rows. */
  entries: readonly { path: string; name: string; kind: string; hidden?: boolean; blocked?: boolean }[];
  /** The one job over many items that Files runs at a time, with its progress and its Undo under the list. */
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
}

function weakOnes(entries: NamesNeeds["entries"]): PickedItem[] {
  const weak = entries.filter((e) => !e.hidden && !e.blocked && isWeak(e.name, e.kind)), known = (e: { name: string }) => !!howOf(e.name) || !!withOldName(e.name, undefined);
  // A file Files cannot look into comes along when one beside it has the same old name (a photo and its raw file).
  const pairs = new Set(weak.filter(known).map(pairOf).filter(Boolean));
  return weak.filter((e) => known(e) || pairs.has(pairOf(e))).map(({ path, name, kind }) => ({ path, name, kind }));
}

export function useNames(needs: NamesNeeds): { rows: MoreRow[]; layer: ComponentChildren } {
  const on = useLabSwitch(NAMES_KEY);
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined; items: PickedItem[] }>();
  // The sheet speaks of one folder: another one on screen, or another workspace, closes it.
  const mine = on && open && open.workspace === needs.workspace && open.folder === needs.folder ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  // Offered only where a name here is weak and there is something to go by.
  const items = useMemo(() => on ? weakOnes(needs.entries) : [], [on, needs.entries]);
  if (!on) return { rows: [], layer: null };
  const rename = (plans: NamePlan[]) => {
    if (!needs.available()) return "Files is busy with another change. Try again in a moment.";
    setOpen(undefined);
    const named = plans.map((plan) => ({ path: plan.path, name: plan.next }));
    needs.jobs.start({ owner: NAMES_KEY, kind: "rename", total: named.length, run: (watch) => runJob("rename", named, undefined, steps, watch), back: (job, watch) => undoJob(job, steps, watch) });
    return undefined;
  };
  return {
    rows: items.length ? [{ key: "names", label: "Suggest better names…", icon: "edit", disabled: !!needs.jobs.running, onSelect: () => setOpen({ folder: needs.folder, workspace: needs.workspace, items }) }] : [],
    layer: mine && <RenameSheet items={mine.items} only="inside" onRename={rename} onClose={() => setOpen(undefined)} />,
  };
}
