// Bringing in workouts from another app: the shared import window, with the questions such a file can need.
import type { BroughtFile } from "@mini/bring/drop";
import { DayOrder, ImportWindow } from "@mini/bring/importWindow";
import { readTableText, TABLE_ACCEPT } from "@mini/bring/sheet";
import { Segmented } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { call, type Desk, messageOf } from "./api";
import { dayInWords, dayOf, shortDate } from "./days";
import { FILE_MAX, type FileChoices } from "./fromFile";
import type { LastImport } from "./importActions";
import { counted } from "./sets";

const word = (n: number): string => counted(n, "workout");

export function ImportWorkouts({ desk, brought, onClose }: { desk: Desk; /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; onClose: () => void }) {
  const [last, setLast] = useState<LastImport | null>(null);
  // Only a way back that is offered; without an answer the window works as well.
  useEffect(() => { call("workouts.import.last.v1", {}).then((r) => setLast(r.last ?? null), () => undefined); }, []);
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { const r = await call("workouts.import.undo.v1", { id }); await desk.refresh(); desk.tell(r.message); } catch (e) { desk.fail(e); }
  }
  return (
    <ImportWindow brought={brought} title="Import workouts" sub="The file that Strong, Hevy or FitNotes exports, or one that Workouts saved. You see what it would add before anything changes."
      label="File with workouts" accept={TABLE_ACCEPT} hint="In Strong and Hevy, look in Settings for Export. The file ends in .csv." explain={messageOf} onClose={onClose} first={{} as FileChoices}
      read={async ([f]) => ({ name: f?.file.name ?? "", text: f ? await readTableText(f.file, FILE_MAX) : "" })}
      look={(file, choices) => call("workouts.import.preview.v1", { text: file.text, ...choices })}
      choose={(found, choices, set) => (found.dayExample || found.asksWeight || found.asksDistance) && (
        <>
          {found.dayExample && <DayOrder dayFirst={found.dayFirst} example={`${found.dayExample.text} is read as ${dayInWords(found.dayExample.date, desk.today)}.`} onChange={(dayFirst) => set({ ...choices, dayFirst })} />}
          {found.asksWeight && <div class="bring-ask"><span class="lbl" aria-hidden="true">Weights in this file</span><Segmented kind="choice" label="Weights in this file" value={found.weightUnit} onChange={(weightUnit) => set({ ...choices, weightUnit })} items={[{ value: "kg", label: "Kilograms" }, { value: "lb", label: "Pounds" }]} /></div>}
          {found.asksDistance && <div class="bring-ask"><span class="lbl" aria-hidden="true">Distances in this file</span><Segmented kind="choice" label="Distances in this file" value={found.distanceUnit} onChange={(distanceUnit) => set({ ...choices, distanceUnit })} items={[{ value: "km", label: "Kilometres" }, { value: "mi", label: "Miles" }]} /></div>}
        </>
      )}
      addLabel={(n) => `Add ${word(n)}`}
      add={async (file, choices) => {
        const r = await call("workouts.import.v1", { text: file.text, name: file.name, ...choices });
        onClose();
        await desk.refresh();
        desk.tell(r.message, r.undo);
      }}
      {...(last ? { last: `${word(last.count)} from ${last.name}, ${shortDate(dayOf(new Date(last.at)), desk.today)}`, onTakeBack: () => void takeBack(last.id) } : {})} />
  );
}
