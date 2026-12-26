// Bringing in a list of bills: the shared import window with the questions a list of bills can need.
import { type ColumnMap, ColumnChoices, DayOrder, ImportWindow } from "@mini/bring/importWindow";
import type { BroughtFile } from "@mini/bring/drop";
import { readTableText, TABLE_ACCEPT } from "@mini/bring/sheet";
import { useEffect, useState } from "preact/hooks";
import { dateText, localDay } from "./days";
import type { LastImport } from "./fileActions";
import { billsWord } from "./outlook";
import { bills, explain } from "./useBills";
import type { Undo } from "./worker";

/** The worker takes at most a million characters, and a list of bills is far smaller. */
const BYTES_MAX = 1024 * 1024;
const FIELDS = [{ id: "name", label: "Name" }, { id: "amount", label: "Amount" }, { id: "due", label: "Next payment", none: "Not in this file" }, { id: "often", label: "How often", none: "Every month" }];

interface Choices { columns?: ColumnMap; dayFirst?: boolean }

export function ImportBills({ brought, onDone, onFail, onClose }: { /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; onDone: (message: string, undo?: Undo) => Promise<void>; onFail: (e: unknown) => void; onClose: () => void }) {
  const [last, setLast] = useState<LastImport | null>(null);
  // Only a way back that is offered; without an answer the window works as well.
  useEffect(() => { bills.call("bills.import.last.v1", {}).then((r) => setLast(r.last), () => undefined); }, []);
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { await onDone((await bills.call("bills.import.undo.v1", { id })).message); } catch (e) { onFail(e); }
  }
  return (
    <ImportWindow brought={brought} title="Import bills" sub="A file that Bills exported, or any list from a spreadsheet (CSV or .xlsx) with a name and an amount. You see what it would add before anything changes."
      label="File with bills" accept={TABLE_ACCEPT} explain={explain} onClose={onClose} first={{} as Choices}
      read={async ([f]) => ({ name: f?.file.name ?? "", text: f ? await readTableText(f.file, BYTES_MAX) : "" })}
      look={(file, choices) => bills.call("bills.import.preview.v1", { text: file.text, ...choices })}
      choose={(found, choices, set) => found.dayExample && <DayOrder dayFirst={found.dayFirst} example={`${found.dayExample.text} is read as ${dateText(found.dayExample.date, localDay(Date.now()))}.`} onChange={(dayFirst) => set({ ...choices, dayFirst })} />}
      adjust={(found, choices, set) => <ColumnChoices columns={found.columns} fields={FIELDS} value={found.used} onChange={(columns) => set({ ...choices, columns })} />}
      addLabel={(n) => `Add ${billsWord(n)}`}
      add={async (file, choices) => {
        const r = await bills.call("bills.import.v1", { text: file.text, name: file.name, ...choices });
        onClose();
        await onDone(r.message, r.undo);
      }}
      {...(last ? { last: `${billsWord(last.count)} from ${last.name}, ${dateText(localDay(last.at), localDay(Date.now()))}`, onTakeBack: () => void takeBack(last.id) } : {})} />
  );
}
