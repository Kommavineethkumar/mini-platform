// Bringing in fill-ups and work from another app: the shared import window, and which vehicle they are for.
import type { BroughtFile } from "@mini/bring/drop";
import { DayOrder, ImportWindow } from "@mini/bring/importWindow";
import { readTableText, TABLE_ACCEPT } from "@mini/bring/sheet";
import { Select } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, vehicles } from "./api";
import type { VehicleRow } from "./core";
import { dateText, localDay } from "./days";
import { FILE_MAX } from "./fromFile";
import type { LastImport } from "./importActions";
import type { Undo } from "./worker";

interface Choices { vehicle: string; dayFirst?: boolean }

export function ImportVehicle({ cars, shown, today, brought, onDone, onFail, onClose }: {
  cars: readonly VehicleRow[]; /** The vehicle on screen, which they are for unless the person says otherwise. */ shown?: string | undefined; today: string; /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined;
  onDone: (message: string, vehicle: string | undefined, undo?: Undo) => Promise<void>; onFail: (e: unknown) => void; onClose: () => void;
}) {
  const [last, setLast] = useState<LastImport | null>(null);
  /** The vehicle that what is shown is for. */
  const to = useRef("new");
  // Only a way back that is offered; without an answer the window works as well.
  useEffect(() => { vehicles.call("vehicles.import.last.v1", {}).then((r) => setLast(r.last ?? null), () => undefined); }, []);
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { await onDone((await vehicles.call("vehicles.import.undo.v1", { id })).message, undefined); } catch (e) { onFail(e); }
  }
  return (
    <ImportWindow brought={brought} title="Import fill-ups" sub="The file that Fuelio, Drivvo or Fuelly exports, one that Car and bike saved, or a table with a date, the odometer and how much went in. You see what it would add before anything changes."
      label="File with fill-ups" accept={TABLE_ACCEPT} explain={explain} onClose={onClose} first={{ vehicle: shown ?? "new" } as Choices}
      read={async ([f]) => ({ name: f?.file.name ?? "", text: f ? await readTableText(f.file, FILE_MAX) : "" })}
      look={async (file, choices) => {
        const say = (vehicle: string) => { to.current = vehicle; return vehicles.call("vehicles.import.preview.v1", { text: file.text, ...choices, vehicle }); };
        // A file that counts in other units is no reason to stop: it is then for a new vehicle, and the choice says so.
        try { return { ...await say(choices.vehicle), vehicle: choices.vehicle }; } catch (e) { if (choices.vehicle === "new" || !/Add it as a new vehicle/.test(explain(e))) throw e; return { ...await say("new"), vehicle: "new", why: explain(e).replace(/ Add it as a new vehicle\.$/, "") }; }
      }}
      choose={(found, choices, set) => (
        <>
          {cars.length > 0 && <Select label="These are for" value={found.vehicle} onChange={(vehicle) => set({ ...choices, vehicle })} hint={"why" in found ? found.why : undefined} options={[...cars.map((c) => ({ value: c.id, label: c.name })), { value: "new", label: `A new vehicle: ${found.newName}` }]} />}
          {found.dayExample && <DayOrder dayFirst={found.dayFirst} example={`${found.dayExample.text} is read as ${dateText(found.dayExample.date, today)}.`} onChange={(dayFirst) => set({ ...choices, vehicle: found.vehicle, dayFirst })} />}
        </>
      )}
      addLabel={(n) => `Add ${n} ${n === 1 ? "entry" : "entries"}`}
      add={async (file, choices) => {
        const r = await vehicles.call("vehicles.import.v1", { text: file.text, name: file.name, ...choices, vehicle: to.current });
        onClose();
        await onDone(r.message, r.vehicle, r.undo);
      }}
      {...(last ? { last: `${last.count} ${last.count === 1 ? "entry" : "entries"} from ${last.name}, ${dateText(localDay(last.at), today)}`, onTakeBack: () => void takeBack(last.id) } : {})} />
  );
}
