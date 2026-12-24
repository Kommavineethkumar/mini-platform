// The dialog in which a column is worked out from others, and the small menu of the "+" after the last heading that leads to it. The
// sentence, the words and the first results are the shared part's (WorkBox); this gives them the table, says what the file will
// hold, and adds the column as one step that Undo takes back.
import { Button, Dialog, MenuItem, Popover } from "@mini/kit";
import type { FileSheet, Work } from "@mini/tables";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Desk, OpenFile, SheetView } from "./desk";
import { nameFor, suggested, usesOf, WorkBox, withChanges, withDigits, workTo } from "./parts";
import { plainIn, roundFrom } from "./works";

/** The "+": an empty column to type in, or one that fills itself. */
export function AddMenu({ anchor, onEmpty, onWork, onClose }: { anchor: HTMLElement; onEmpty: () => void; onWork: () => void; onClose: () => void }) {
  const r = anchor.getBoundingClientRect(), width = 220, then = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <Popover x={Math.max(8, Math.min(r.left, window.innerWidth - width - 8))} y={r.bottom + 4} width={width} label="Add a column" onClose={onClose}>
      <MenuItem icon="plus" onClick={then(onEmpty)}>Empty column</MenuItem>
      <MenuItem icon="columns" onClick={then(onWork)}>Work out a column…</MenuItem>
    </Popover>
  );
}

/** Rows past which it takes long enough to be felt. */
const LONG = 20_000;
const cellsOf = (s: FileSheet) => ({ column: (c: number) => s.columns[c], key: (r: number, c: number) => s.key(r, c), text: (r: number, c: number) => s.text(r, c) });

/** `at`: the column that is to be worked out another way. `about`: the one whose menu was open. */
export function WorkDialog({ desk, file, view, at, about, onDone, onClose }: { desk: Desk; file: OpenFile; view: SheetView; at?: number; about?: number; onDone: (column: number) => void; onClose: () => void }) {
  const sheet = view.shown, old = at === undefined ? undefined : sheet.columns[at], round = useMemo(() => roundFrom(sheet.columns, at), [sheet, at]);
  const start = useMemo((): Work | null => {
    if (old?.work && usesOf(old.work).every((c) => c >= 0)) return old.work;
    const w = suggested(sheet, about);
    return w && withDigits(w, cellsOf(sheet), () => Array.from({ length: sheet.rows }, (_, r) => r));
  }, []);
  const [work, setWork] = useState(start), [name, setName] = useState(old?.name ?? ""), [busy, setBusy] = useState(false);
  const called = (name.replace(/\s+/g, " ").trim() || (work ? nameFor(sheet, work, at) : "")).slice(0, 200);
  // The sheet as it would read, without touching the one on screen: it is cheap, for results are worked out when they are looked at.
  const tried = useMemo(() => {
    if (!work) return null;
    const named = file.edits.columns(file.sheet), ids = named.map((c) => c.col), id = at === undefined ? Math.max(-1, ...ids, view.base.columns.length - 1) + 1 : ids[at], one = { col: id, name: called, work: workTo(work, (c) => ids[c]) };
    const columns = at === undefined ? [...named, one] : named.map((c) => (c.col === id ? one : c));
    return { sheet: withChanges(view.base, { ...file.edits.changed(file.sheet), columns }), column: at ?? named.length };
  }, [sheet, work, called]);
  /** A row of totals at the end is a row like any other to a column that adds all of them up. */
  const total = work?.do === "share" && view.base.notes.some((n) => /^The last row adds up/.test(n)) ? "The last row adds up the ones above it, and is counted here as well. " : "";
  const says = (): string => {
    if (!work) return "";
    if (file.made) return "Saved as an Excel file it stays a formula. Saved as CSV, only the results are kept.";
    if (file.table?.kind === "csv") return "A CSV file keeps the results only. They follow your changes while it is open here.";
    return plainIn(sheet, work) ?? "In Excel it is a formula, so it goes on working there.";
  };
  // Every cell of a workbook is looked at for it, which on a very long table waits until nothing was changed for a moment.
  const long = sheet.rows > LONG && file.table?.kind === "xlsx" && !file.made, now = useMemo(() => (long ? "" : says()), [sheet, work]), [later, setLater] = useState("");
  useEffect(() => {
    if (!long) return;
    setLater("");
    const t = setTimeout(() => setLater(says()), 300);
    return () => clearTimeout(t);
  }, [sheet, work]);
  const foot = long ? later || "Looking at what Excel would make of it…" : now;
  const go = async (): Promise<void> => {
    if (!work || busy) return;
    setBusy(true);
    const column = await desk.workOut(called, work, at);
    setBusy(false);
    // Where the file cannot take it, the desk says why, over this.
    onClose();
    if (column !== null) onDone(column);
  };
  return (
    <Dialog title={old ? "Change how it is worked out" : "Work out a column"} width={540} first=".tb-ask-line .inp" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!work || busy} onClick={() => void go()}>{old ? "Change column" : "Add column"}</Button></>}>
      {work || sheet.columns.length ? <WorkBox sheet={sheet} work={work} onWork={setWork} name={name} onName={setName} from={(c) => !round.has(c)} tried={tried} at={at} foot={foot && total + foot} /> : <p class="refused">There is nothing in this table to work with yet.</p>}
    </Dialog>
  );
}
