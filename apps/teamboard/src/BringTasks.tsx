// Import and export of a board's tasks, as Board holds them: the window (BringDialog.tsx, loaded when it is first opened), the
// way back on the toast after an import, and the CSV file that Export saves.
import type { ComponentType } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import { useBrought } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { saveCsv } from "@mini/bring/save";
import { dayStamp, fileTitle } from "@mini/bring/text";
import type { BringDialogProps } from "./BringDialog";
import { takeBack } from "./bringBoard";
import { boardCsv, exportName } from "./bringExport";
import { takenBackWords } from "./bringPlan";
import { tasksWord } from "./bringText";
import { explain } from "./core";
import type { BoardData, Milestone } from "./core";
import { viewStore } from "./viewStore";

/** The words on the toast's button, which the shell sends back. Not "Undo": other messages here have that one ("Bring up in a meeting"), and a press
 *  meant for them must not take a whole import back. */
const TAKE_BACK = "Take them back";
type Shared = Omit<BringDialogProps, "store" | "onDone" | "onClose" | "takeBackId" | "brought">;
export interface BringTasksProps extends Shared {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** The board changed underneath: read it again, and say this to a screen reader. */
  onChanged: (message: string) => void;
}

export function BringTasks({ open, onOpen, onClose, onChanged, ...p }: BringTasksProps) {
  const [Window, setWindow] = useState<ComponentType<BringDialogProps> | null>(null);
  const [back, setBack] = useState<string>();
  const [brought, setBrought] = useState<BroughtFile[] | undefined>();
  useBrought((take) => onBroughtFiles(mini, take), (files) => { setBack(undefined); setBrought(files); onOpen(); });
  const store = useMemo(() => viewStore(p.workspace), [p.workspace]);
  /** The import the toast's button takes back: the last one, while this board is open. */
  const last = useRef<string>();
  useEffect(() => {
    if (!open || Window) return;
    let live = true;
    import("./BringDialog").then((m) => { if (live) setWindow(() => m.BringDialog); }, () => { if (live) { mini.ui.toastError("Import could not open. Try again."); onClose(); } });
    return () => { live = false; };
  }, [open, Window]);

  const told = (message: string, undo?: string) => {
    last.current = undo;
    if (undo) mini.ui.toast(message, TAKE_BACK); else mini.ui.toast(message);
    onChanged(message);
  };
  const undoNow = useRef<() => void>(() => {});
  undoNow.current = () => {
    const id = last.current;
    if (!id) return;
    last.current = undefined;
    // On a shared board they go one after another, for everyone: the window asks first and shows how far it is.
    if (!p.change) { setBack(id); onOpen(); return; }
    p.change((s) => takeBack(s, id, p.isTied)).then((r) => told(r ? takenBackWords(r, r.from) : "That import can no longer be taken back."), (e) => mini.ui.toastError(explain(e)));
  };
  useEffect(() => mini.on("command", (cmd: { name?: string; args?: unknown }) => {
    if (cmd?.name === "toast.action" && (cmd.args as { action?: unknown } | undefined)?.action === TAKE_BACK) undoNow.current();
  }), []);

  return open && Window ? <Window {...p} store={store} takeBackId={back} brought={brought} onDone={told} onClose={() => { setBack(undefined); setBrought(undefined); onClose(); }} /> : null;
}

/** Stands in on a board the person can only look at: files brought to it are turned away in words. */
export function NoImport() {
  useBrought((take) => onBroughtFiles(mini, take), () => "You can only look at this board. Open a board you can add to, then try again.");
  return null;
}

/** Saves every task of the board as a CSV file, whatever is filtered on screen. */
export function exportTasks(d: BoardData, milestones: readonly Milestone[]): void {
  const name = `${fileTitle(exportName(d), "Board")} ${dayStamp()}.csv`;
  if (saveCsv(name, boardCsv(d, milestones))) mini.ui.toast(`Exported ${tasksWord(d.tasks.length)} to ${name}`);
  else mini.ui.toastError("The file could not be saved. Try again.");
}
