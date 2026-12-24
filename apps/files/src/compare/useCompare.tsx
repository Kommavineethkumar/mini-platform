// Compare two files (Labs, `labsCompare`): one row in a file's More menu, Compare while two files are picked, and what they open.
// With the switch off none of it exists.
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { ComparePicker } from "./ComparePicker";
import { CompareSheet } from "./CompareSheet";

export const COMPARE_KEY = "labsCompare";

export interface Comparing {
  /** The row for the open file's More menu. */
  rows: (path: string) => MoreRow[];
  /** Compare these two, or nothing while the switch is off. */
  pair?: (a: string, b: string) => void;
  layer: ComponentChildren;
}

export function useCompare({ workspace, holdsDraft }: { workspace: string | undefined; holdsDraft: (path: string) => boolean }): Comparing {
  const on = useLabSwitch(COMPARE_KEY);
  const [open, setOpen] = useState<{ workspace: string | undefined; a: string; b?: string }>();
  const mine = on && open && open.workspace === workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  if (!on) return { rows: () => [], layer: null };
  const close = () => setOpen(undefined);
  return {
    rows: (path) => [{ key: "compare-file", label: "Compare with…", icon: "beside", onSelect: () => setOpen({ workspace, a: path }) }],
    pair: (a, b) => setOpen({ workspace, a, b }),
    layer: mine && (mine.b === undefined ? <ComparePicker path={mine.a} onPick={(b) => setOpen({ ...mine, b })} onClose={close} />
      : <CompareSheet key={`${mine.a}\n${mine.b}`} paths={[mine.a, mine.b]} drafts={[mine.a, mine.b].filter(holdsDraft)} onClose={close} />),
  };
}
