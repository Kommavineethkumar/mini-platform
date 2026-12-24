// Which Canvas boards the open table is on, and laying it out on one (Canvas, Labs "Boards as notes, tables and files";
// docs/design/boards-out-and-back.md, "The way back"). The menu of the file's name says "On the board Launch plan" under the file, and More has one
// row: "Lay out on a board…", or "Open its board" once it is on one. The bar itself gets nothing: it has its six controls.
//
// Canvas alone knows it, on this device. It is asked when a CSV or TSV file of the workspace is in front and when the person comes back
// to it, never on a timer, and is told the file's path and nothing that is in it. Without an answer (no Canvas, an older one, its switch off) there are no
// rows. An Excel file is not asked about: Canvas keeps none in step. Tables may not open other apps' views, so Canvas is opened with an intent.
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import { CANVAS_OPEN_INTENT, LAY_OUT_LABEL, layOutParams, onBoardSub, onBoardsWords, ON_BOARD_ICON, OPEN_BOARD_LABEL, watchOnBoards, type OnBoard } from "@mini/sdk/onBoards";
import { useEffect, useState } from "preact/hooks";
import type { OpenFile } from "./desk";

/** A saved CSV or TSV of the workspace, whose rows Canvas can read. A link leads to a file kept somewhere else. */
export const boardPath = (f: OpenFile | null | undefined): string | null => (f?.status === "ready" && !f.made && f.path && f.readOnly !== "link" && /\.(?:csv|tsv)$/i.test(f.path) ? f.path : null);

/** The boards of this file, the newest first; null while Canvas does not offer it. */
export function useOnBoards(path: string | null, workspace: string | undefined): OnBoard[] | null {
  const at = path && JSON.stringify([workspace, path]);
  const [said, setSaid] = useState<{ at: string; on: OnBoard[] | null } | null>(null);
  useEffect(() => (path && at ? watchOnBoards(mini, "table", path, (on) => setSaid({ at, on })) : undefined), [at]);
  return said && said.at === at ? said.on : null;
}

const openCanvas = (data: Record<string, unknown>) => {
  // Mini itself says when no app takes it: only a send that broke is said here.
  void Promise.resolve().then(() => mini.intents.send({ intent: CANVAS_OPEN_INTENT, data })).catch(() => mini.ui.toastError("Canvas could not be opened. Try again."));
};

/** Under the file's own row in the menu of its name: where it is. One row for each board, three at most: more of them are few people's. */
const SHOWN = 3;
export function OnBoardRows({ on, close }: { on: readonly OnBoard[] | null; close: () => void }) {
  return <>{(on ?? []).slice(0, SHOWN).map((b) => <MenuItem key={JSON.stringify(b.back)} icon={ON_BOARD_ICON} sub={onBoardSub(b)} onClick={() => { close(); openCanvas({ ...b.back }); }}>{onBoardsWords([b])}</MenuItem>)}</>;
}
export const onBoardRows = (on: readonly OnBoard[] | null): number => Math.min(SHOWN, on?.length ?? 0);

/** The row in More. Canvas reads the file as it is saved, so changes that are not saved yet are said here. */
export function LayOutRow({ on, path, unsaved, close }: { on: readonly OnBoard[] | null; path: string | null; unsaved: boolean; close: () => void }) {
  const [first] = on ?? [];
  if (!on || !path) return null;
  return first ? <MenuItem icon={ON_BOARD_ICON} sub={first.title} onClick={() => { close(); openCanvas({ ...first.back }); }}>{OPEN_BOARD_LABEL}</MenuItem>
    : <MenuItem icon={ON_BOARD_ICON} sub={unsaved ? "As it was last saved" : undefined} onClick={() => { close(); openCanvas(layOutParams("table", path, Date.now())); }}>{LAY_OUT_LABEL}</MenuItem>;
}
