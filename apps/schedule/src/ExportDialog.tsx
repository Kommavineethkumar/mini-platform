// Which events go into the calendar file, asked only when some of them are over. Everything is the first choice: a copy of
// a schedule should be all of it.
import { Button, Dialog, Segmented } from "@mini/kit";
import { useState } from "preact/hooks";
import { eventsSaid } from "./calendarFile";

export function ExportDialog({ all, coming, onExport, onClose }: { all: number; coming: number; onExport: (fromToday: boolean) => void; onClose: () => void }) {
  const [range, setRange] = useState<"all" | "today">("all");
  const n = range === "all" ? all : coming;
  return (
    <Dialog title="Export events" width={440} onClose={onClose} sub="A calendar file (.ics) that Schedule, Google, Outlook and Apple can read."
      footer={<><span class="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={n === 0} onClick={() => onExport(range === "today")}>{`Export ${eventsSaid(n)}`}</Button></>}>
      <div class="import-choice">
        <span aria-hidden="true">Which events</span>
        <Segmented kind="choice" label="Which events" value={range} items={[{ value: "all", label: "Everything" }, { value: "today", label: "From today on" }]} onChange={setRange} />
      </div>
    </Dialog>
  );
}
