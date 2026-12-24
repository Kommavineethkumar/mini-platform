// Taking everything out: the list as a spreadsheet file and the photos beside it, in one ZIP that Belongings can read back.
import { saveZip } from "@mini/bring";
import { mini } from "@mini/sdk";
import { BusyButton, Button, Dialog, ErrorNote } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { explain } from "./api";
import { listZip } from "./listOpen";
import { type Photo, photoKey } from "./photos";
import { compareNames, readThing, type Thing } from "./thing";

/** The records as they are kept, sold things too. The view reads its own storage, so no action has to hand out everything at once. */
async function keptThings(): Promise<Thing[]> {
  const { entries } = await mini.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: "thing:", limit: 2000 });
  return entries.flatMap((e) => readThing(e.value) ?? []).sort(compareNames);
}
async function photosOf(t: Thing): Promise<string[]> {
  if (!t.photos.length) return [];
  const keys = t.photos.map((p) => photoKey(t.id, p)), { values } = await mini.cap<{ values: Record<string, unknown> }>("storage.kv", "getMany", { keys });
  return keys.flatMap((k) => { const url = (values[k] as Photo | undefined)?.url; return url ? [url] : []; });
}

export function ExportDialog({ count, today, currency, onSay, onClose }: { count: number; today: string; currency: string; onSay: (text: string) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  /** Many photos do not fit one file: how many files were saved, and the thing the next one begins with. */
  const [saved, setSaved] = useState({ files: 0, next: 0 });
  const all = useRef<Thing[]>([]);
  async function save(): Promise<void> {
    setBusy(true); setError("");
    try {
      if (!saved.files) all.current = await keptThings();
      const { bytes, next } = await listZip(all.current, saved.next, currency, photosOf), last = next >= all.current.length;
      if (!saveZip(`Belongings ${today}${saved.files || !last ? ` part ${saved.files + 1}` : ""}.zip`, bytes)) throw new Error("This window could not save the file.");
      if (last) { onClose(); onSay(`Exported ${count} ${count === 1 ? "thing" : "things"}.`); return; }
      setSaved({ files: saved.files + 1, next });
    } catch (e) { setError(explain(e)); }
    setBusy(false);
  }
  return (
    <Dialog title="Export everything" width={440} onClose={onClose} footer={<><Button onClick={onClose}>{saved.files ? "Close" : "Cancel"}</Button><BusyButton kind="primary" busy={busy} busyLabel="Collecting photos…" disabled={!count} onClick={() => void save()}>{saved.files ? `Save part ${saved.files + 1}` : "Save file"}</BusyButton></>}>
      <div class="bring-form">
        {saved.files ? <p role="status">{`Part ${saved.files} is saved. There are many photos, so the rest goes into another file. Keep all parts together.`}</p>
          : <p>A ZIP file with your list as a spreadsheet file and your photos as pictures. Belongings can read it back. It holds everything written down, also who has what, but not past loans.</p>}
        <p class="bring-hint">The file is not encrypted, so keep it where only you can open it. For the insurance, use For insurance instead: it leaves out your notes and loans.</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
