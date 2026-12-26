// Bringing in calendar files, and saving a trip as one. The windows only ask and show; the worker reads the file.
import { ImportWindow } from "@mini/bring/importWindow";
import type { BroughtFile } from "@mini/bring/drop";
import { saveIcs, saveMarkdown } from "@mini/bring/save";
import { FileRefusal, fileTitle, readText } from "@mini/bring/text";
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, Segmented, Select } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { TripRow } from "./core";
import { dateText, localDay } from "./days";
import type { LastImport } from "./fileActions";
import { type Desk, explain, trips } from "./shared";

/** What the worker takes in one go. */
const BYTES_MAX = 1_000_000;
const FILES_MAX = 20;

export function ImportTrip({ trip, brought, desk, onTakenBack, onOpen, onClose }: { /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; /** The trip it was opened from. */ trip?: string; desk: Desk; /** The way back in the message about the import has nothing left to do. */ onTakenBack: () => void; onOpen: (id: string) => void; onClose: () => void }) {
  const [last, setLast] = useState<LastImport | null>(null);
  // Only a way back that is offered; without an answer the window works as well.
  useEffect(() => { trips.call("trips.import.last.v1", {}).then((r) => setLast(r.last), () => undefined); }, []);
  async function takeBack(id: string): Promise<void> {
    onClose();
    try {
      const r = await desk.takingBack(() => trips.call("trips.import.undo.v1", { id }));
      onTakenBack();
      await desk.reload();
      desk.tell(r.message);
    } catch (e) { desk.fail(e); }
  }
  return (
    <ImportWindow brought={brought} title="Import from a calendar file" sub="A file ending in .ics, from an airline, a hotel, a travel planner or a calendar. You see what it would add before anything changes."
      label="Calendar file" accept=".ics,.ical,.ifb,text/calendar" multiple explain={explain} onClose={onClose} first={(trip ? { target: trip } : {}) as { target?: string }}
      read={async (files) => {
        if (files.length > FILES_MAX) throw new FileRefusal(`Choose at most ${FILES_MAX} files at a time.`, "too-many");
        if (files.reduce((n, f) => n + f.file.size, 0) > BYTES_MAX) throw new FileRefusal("This is larger than 1 MB. Export a shorter time from your calendar, then choose that file.", "too-big");
        const texts: string[] = [];
        for (const f of files) texts.push(await readText(f.file, BYTES_MAX));
        return { text: texts.join("\n"), name: files.length === 1 ? files[0]?.file.name ?? "" : `${files.length} files` };
      }}
      look={(file, choices) => trips.call("trips.import.preview.v1", { text: file.text, ...choices })}
      choose={(found, _choices, set) => <Select label="Add to" value={found.target} onChange={(target) => set({ target })} options={found.targets} />}
      addLabel={(n) => `Add ${n} ${n === 1 ? "thing" : "things"}`}
      add={async (file, choices) => {
        const r = await trips.call("trips.import.v1", { ...file, ...choices });
        onClose();
        if (r.trip) onOpen(r.trip.id);
        await desk.reload();
        desk.tell(r.message, r.undo);
      }}
      {...(last ? { last: `${last.what} from ${last.name}, ${dateText(localDay(last.at), localDay(Date.now()))}`, onTakeBack: () => void takeBack(last.id) } : {})} />
  );
}

export function ExportTrip({ trip, desk, hasDetails, onClose }: { trip: TripRow; desk: Desk; /** A booking has a code, a phone number or a note. */ hasDetails: boolean; onClose: () => void }) {
  const [format, setFormat] = useState<"ics" | "md">("ics");
  const [details, setDetails] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(): Promise<void> {
    setBusy(true); setError("");
    try {
      const f = await trips.call("trips.export.v1", { trip: trip.id, format, bookings: details }), file = `${fileTitle(f.name, "Trip")}.${format}`;
      if (format === "ics" && !f.count) throw new Error("Nothing in this trip has a day yet, so a calendar would stay empty.");
      if (!(format === "ics" ? saveIcs : saveMarkdown)(file, f.text)) throw new Error("The file could not be saved from this window.");
      onClose();
      desk.tell(`Exported ${file}`, undefined, format === "ics" && f.ideas ? `${f.ideas === 1 ? "1 thing has" : `${f.ideas} things have`} no day, so ${f.ideas === 1 ? "it is" : "they are"} not in the file.` : undefined);
    } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Export the trip" width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Exporting…" onClick={() => void save()}>Export</BusyButton></>}>
      <div class="tr-form">
        <div class="tr-field">
          <Segmented kind="choice" label="Kind of file" value={format} onChange={setFormat} items={[{ value: "ics", label: "For a calendar" }, { value: "md", label: "As text" }]} />
          <p class="hint">{format === "ics" ? "Flights, stays and plans with their days and times (.ics). Any calendar opens it, and Trips reads it back." : "The whole trip with ideas and the packing list, as Markdown (.md)."}</p>
        </div>
        {hasDetails && <Checkbox checked={details} onChange={setDetails} label="Include booking codes, phone numbers and notes" sub="Whoever has a code can often change the booking." />}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
