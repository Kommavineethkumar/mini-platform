// Bringing in habits from a file: the shared import window, and what is inside the file Loop Habit Tracker makes.
import { DayOrder, ImportWindow } from "@mini/bring/importWindow";
import { readTableText, TABLE_ACCEPT, tableText } from "@mini/bring/sheet";
import { decodeText, FileRefusal, readBytes } from "@mini/bring/text";
import { isZip, openZip, type ZipEntry } from "@mini/bring/unzip";
import type { BroughtFile } from "@mini/bring/drop";
import { useEffect, useState } from "preact/hooks";
import { localDay, longDate, parseDate } from "./days";
import type { LastImport, Undo } from "./fileActions";
import { explain, type useHabits } from "./useHabits";

const ZIP_MAX = 20 * 1024 * 1024;
/** What the worker takes: a file that is longer in letters is refused there. */
const TEXT_BYTES_MAX = 1_000_000;

interface Brought { name: string; text: string; habits?: string; loop?: boolean }

/** The entry of this name that is highest up: Loop keeps one Checkmarks.csv for all habits, and one more in each habit's folder. */
const topmost = (entries: readonly ZipEntry[], name: string): ZipEntry | undefined => {
  const depth = (e: ZipEntry): number => e.path.split("/").length;
  const all = entries.filter((e) => e.name.toLowerCase() === name).sort((a, b) => depth(a) - depth(b)), [first] = all;
  return first && depth(first) <= 2 ? first : undefined;
};

async function readFiles(files: readonly BroughtFile[]): Promise<Brought> {
  const byName = (name: string): BroughtFile | undefined => files.find((f) => f.file.name.toLowerCase() === name);
  const checks = byName("checkmarks.csv"), about = byName("habits.csv"), [f] = checks ? [checks] : files;
  if (!f) throw new FileRefusal("Choose a file.", "damaged");
  const name = f.file.name, bytes = await readBytes(f.file, /\.(?:zip|xls[xm]?)$/i.test(name) ? ZIP_MAX : TEXT_BYTES_MAX);
  if (isZip(bytes)) {
    const { entries } = openZip(bytes, { each: 5 * 1024 * 1024, total: 10 * 1024 * 1024 });
    if (entries.some((e) => e.path === "xl/workbook.xml")) return { name, text: await readTableText(f.file, TEXT_BYTES_MAX) };
    const marks = topmost(entries, "checkmarks.csv"), habits = topmost(entries, "habits.csv");
    if (!marks) throw new FileRefusal("There is no list of habits in this file. In Loop Habit Tracker, choose Export as CSV in the settings.", "damaged");
    return { name, text: await marks.text(), loop: true, ...(habits ? { habits: await habits.text() } : {}) };
  }
  const text = await tableText(bytes);
  if (f !== checks) return { name, text };
  return { name, text, loop: true, ...(about ? { habits: decodeText(await readBytes(about.file, TEXT_BYTES_MAX)) } : {}) };
}

export function ImportHabits({ brought, send, onDone, onFail, onClose }: { /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; send: ReturnType<typeof useHabits>["send"]; onDone: (message: string, undo?: Undo) => Promise<void>; onFail: (e: unknown) => void; onClose: () => void }) {
  const [last, setLast] = useState<LastImport | null>(null);
  // Only a way back that is offered; without an answer the window works as well.
  useEffect(() => { send("habits.import.last.v1", {}).then((r) => setLast(r.last ?? null), () => undefined); }, []);
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { await onDone((await send("habits.import.undo.v1", { id })).message); } catch (e) { onFail(e); }
  }
  const day = (text: string): string => longDate(parseDate(text) ?? localDay(), localDay());
  return (
    <ImportWindow brought={brought} title="Import habits" sub="The file Loop Habit Tracker exports, one that Habits saved, or a table with days and habits. You see what it would add before anything changes."
      label="File with habits" accept={`.zip,application/zip,${TABLE_ACCEPT}`} multiple explain={explain} onClose={onClose} first={{} as { dayFirst?: boolean }}
      read={readFiles}
      look={({ name: _name, ...file }, choices) => send("habits.import.preview.v1", { ...file, ...choices })}
      choose={(found, _choices, set) => found.dayExample && <DayOrder dayFirst={found.dayFirst} example={`${found.dayExample.text} is read as ${day(found.dayExample.date)}.`} onChange={(dayFirst) => set({ dayFirst })} />}
      addLabel={(n, found) => (found.made ? `Add ${n === 1 ? "1 habit" : `${n} habits`}` : `Add ${found.days === 1 ? "1 day" : `${found.days.toLocaleString("en")} days`}`)}
      add={async (file, choices) => {
        const r = await send("habits.import.v1", { ...file, ...choices });
        onClose();
        await onDone(r.message, r.undo);
      }}
      {...(last ? { last: `${last.what} from ${last.name}, ${longDate(localDay(new Date(last.at)), localDay())}`, onTakeBack: () => void takeBack(last.id) } : {})} />
  );
}
