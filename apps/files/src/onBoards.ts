// "Lay out on a board…" for the open CSV or TSV file, or "Open its board" once it is on one (Canvas, Labs "Boards as notes, tables and
// files"; docs/design/boards-out-and-back.md, "The way back"): one row behind "More…" in the file's menu. Canvas alone knows which board a file is
// on. It is asked when such a file opens here and when the person comes back to it, never on a timer, and is told the path and nothing that
// is in the file. Without an answer (no Canvas, an older one, its switch off) there is no row. Opening Canvas is an intent, as every hand-off of Files is.
import { mini } from "@mini/sdk";
import { CANVAS_OPEN_INTENT, LAY_OUT_LABEL, layOutParams, ON_BOARD_ICON, OPEN_BOARD_LABEL, watchOnBoards, type OnBoard } from "@mini/sdk/onBoards";
import { useEffect, useState } from "preact/hooks";
import type { MoreRow } from "./MoreMenu";
import { pathSafety } from "./policy";

const laysOut = (path: string | null | undefined): path is string => !!path && /\.(?:csv|tsv)$/i.test(path) && !pathSafety(path).blocked;

/** The row for the file `path` names, or none. `unsaved`: Canvas reads the file as it is saved. */
export function useOnBoards(path: string | null | undefined, workspace: string | undefined): { rows(file: string, unsaved: boolean): MoreRow[] } {
  const about = laysOut(path) ? path : null, at = about && JSON.stringify([workspace, about]);
  const [said, setSaid] = useState<{ at: string; on: OnBoard[] | null } | null>(null);
  useEffect(() => (about && at ? watchOnBoards(mini, "table", about, (on) => setSaid({ at, on })) : undefined), [at]);
  const open = (data: Record<string, unknown>) => {
    // Mini itself says when no app takes it: only a send that broke is said here.
    void Promise.resolve().then(() => mini.intents.send({ intent: CANVAS_OPEN_INTENT, data })).catch(() => mini.ui.toastError("Canvas could not be opened. Try again."));
  };
  return {
    rows(file, unsaved) {
      const on = file === about && said?.at === at ? said.on : null, [first] = on ?? [];
      if (!on) return [];
      return [first ? { key: "on-board", label: OPEN_BOARD_LABEL, icon: ON_BOARD_ICON, sub: first.title, onSelect: () => open({ ...first.back }) }
        : { key: "on-board", label: LAY_OUT_LABEL, icon: ON_BOARD_ICON, ...(unsaved ? { sub: "As it was last saved" } : {}), onSelect: () => open(layOutParams("table", file, Date.now())) }];
    },
  };
}
