// Bringing in a list of chores: the shared import window with the questions a list of chores can need.
import { type ColumnMap, ColumnChoices, DayOrder, ImportWindow } from "@mini/bring/importWindow";
import type { BroughtFile } from "@mini/bring/drop";
import { readTableText, TABLE_ACCEPT } from "@mini/bring/sheet";
import { useEffect, useState } from "preact/hooks";
import { fullDate, dateText, localDay } from "./days";
import type { LastImport } from "./fileActions";
import { chores, explain } from "./useChores";
import type { Undo } from "./worker";

const BYTES_MAX = 1024 * 1024;
const FIELDS = [{ id: "name", label: "Name" }, { id: "often", label: "How often" }, { id: "last", label: "Last done", none: "Not in this file" }, { id: "place", label: "Place", none: "Not in this file" }];
const choresWord = (n: number): string => (n === 1 ? "1 chore" : `${n} chores`);

interface Choices { columns?: ColumnMap; dayFirst?: boolean }

export function ImportChores({ brought, onDone, onFail, onClose }: { /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; onDone: (message: string, undo?: Undo) => Promise<void>; onFail: (e: unknown) => void; onClose: () => void }) {
  const [last, setLast] = useState<LastImport | null>(null);
  // Only a way back that is offered; without an answer the window works as well.
  useEffect(() => { chores.call("chores.import.last.v1", {}).then((r) => setLast(r.last ?? null), () => undefined); }, []);
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { await onDone((await chores.call("chores.import.undo.v1", { id })).message); } catch (e) { onFail(e); }
  }
  return (
    <ImportWindow brought={brought} title="Import chores" sub="A file that Chores exported, or any list from a spreadsheet (CSV or .xlsx) with a name and how often. You see what it would add before anything changes."
      label="File with chores" accept={TABLE_ACCEPT} explain={explain} onClose={onClose} first={{} as Choices}
      read={async ([f]) => ({ name: f?.file.name ?? "", text: f ? await readTableText(f.file, BYTES_MAX) : "" })}
      look={(file, choices) => chores.call("chores.import.preview.v1", { text: file.text, ...choices })}
      choose={(found, choices, set) => found.dayExample && <DayOrder dayFirst={found.dayFirst} example={`${found.dayExample.text} is read as ${fullDate(found.dayExample.date)}.`} onChange={(dayFirst) => set({ ...choices, dayFirst })} />}
      adjust={(found, choices, set) => <ColumnChoices columns={found.columns} fields={FIELDS} value={found.used} onChange={(columns) => set({ ...choices, columns })} />}
      addLabel={(n) => `Add ${choresWord(n)}`}
      add={async (file, choices) => {
        const r = await chores.call("chores.import.v1", { text: file.text, name: file.name, ...choices });
        onClose();
        await onDone(r.message, r.undo);
      }}
      {...(last ? { last: `${choresWord(last.count)} from ${last.name}, ${dateText(localDay(last.at), localDay(Date.now()))}`, onTakeBack: () => void takeBack(last.id) } : {})} />
  );
}
