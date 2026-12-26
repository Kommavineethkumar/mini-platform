// Bringing in a list of things: choose the file, see what would be added and what is left out and why, then one button.
import { BringFiles, BringPreview, type BroughtFile, LastImport, refusalWords, TABLE_ACCEPT, useGiven } from "@mini/bring";
import { BusyButton, Button, Dialog, Disclosure, ErrorNote, Segmented, Select } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { belongings, explain } from "./api";
import { fullDate } from "./days";
import { type Column, FIELDS, freshThings, openList, type Places, readList } from "./listFile";
import { type OpenedList, openListFile, pictureFrom } from "./listOpen";
import { toKept } from "./money";
import type { ThingRow } from "./rows";
import { THINGS_MAX } from "./thing";
import { sayMoney } from "./viewMoney";
import type { Actions, Undo } from "./worker";

const PART = 100;
const SHOWN = 5;
const things = (n: number): string => `${n} ${n === 1 ? "thing" : "things"}`;
const photosWord = (n: number): string => `${n} ${n === 1 ? "photo" : "photos"}`;
type Last = Actions["belongings.import.last.v1"]["output"]["last"];

export function ImportDialog({ rows, brought, today, currency, onSay, reload, onClose }: { rows: ThingRow[]; /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; today: string; currency: string; onSay: (text: string, undo?: Undo) => void; reload: () => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<(OpenedList & { name: string }) | null>(null);
  const [chosen, setChosen] = useState<Places>({}), [dayFirst, setDayFirst] = useState<boolean | undefined>();
  const [last, setLast] = useState<Last>(null), [error, setError] = useState(""), [busy, setBusy] = useState("");
  const readLast = (): void => { belongings.call("belongings.import.last.v1", {}).then((r) => setLast(r.last), () => { /* the line is only an offer */ }); };
  useEffect(readLast, []);

  const table = useMemo(() => (file ? openList(file.text) : null), [file]), open = table && !("help" in table) ? table : null;
  const at = useMemo(() => ({ ...open?.guess, ...chosen }), [open, chosen]);
  const read = useMemo(() => (open && at.name !== undefined && at.name >= 0 ? readList(open, at, today, currency, dayFirst) : null), [open, at, today, currency, dayFirst]);
  const add = useMemo(() => { const fresh = read ? freshThings(read.things, (t) => t.given, rows) : []; return read?.things.filter((_, i) => fresh[i]) ?? []; }, [read, rows]);
  const photos = add.reduce((n, t) => n + t.photos.filter((p) => file?.photos.has(p)).length, 0), missing = add.reduce((n, t) => n + t.photos.length, 0) - photos;
  const known = (read?.things.length ?? 0) - add.length, room = THINGS_MAX - rows.length;
  const problem = table && "help" in table ? table.help : open && !read ? "Choose which column holds the names of the things."
    : add.length > room ? `Belongings holds up to ${THINGS_MAX} things, and there is room for ${room > 0 ? room : "no"} more. Import a shorter list, or delete things you no longer need.` : "";

  async function choose([picked]: BroughtFile[]): Promise<void> {
    if (!picked) return;
    setError(""); setFile(null); setChosen({}); setDayFirst(undefined);
    try { setFile({ ...await openListFile(picked), name: picked.file.name }); } catch (e) { setError(refusalWords(e)); }
  }

  useGiven(brought, (given) => { if (!busy) void choose(given); });

  async function run(): Promise<void> {
    if (!file || busy) return;
    setBusy("Adding…"); setError("");
    let undo: Undo | undefined, id: string | undefined, added = 0, lost = 0, seen = 0;
    try {
      const kept: { id: string; photos: string[] }[] = [];
      for (let i = 0; i < add.length; i += PART) {
        const part = add.slice(i, i + PART), r = await belongings.call("belongings.import.v1", { ...(id ? { import: id } : {}), name: file.name, things: part.map((t) => t.given) });
        id ??= r.import;
        undo ??= r.undo;
        r.ids.forEach((thing, n) => { if (thing) { added++; kept.push({ id: thing, photos: part[n]?.photos ?? [] }); } });
      }
      for (const t of kept) {
        for (const path of t.photos) {
          const entry = file.photos.get(path);
          if (!entry || !id) continue;
          setBusy(`Adding photo ${++seen} of ${photos}…`);
          // A picture that cannot be read leaves the thing as it is, and is counted.
          try { await belongings.call("belongings.import.photo.v1", { import: id, id: t.id, ...await pictureFrom(entry) }); } catch { lost++; }
        }
      }
      onClose();
      await reload();
      onSay(`Added ${things(added)} from ${file.name}.${lost ? ` ${photosWord(lost)} could not be added.` : ""}`, undo);
    } catch (e) {
      setError(added ? `${things(added)} ${added === 1 ? "was" : "were"} added, then it stopped. ${explain(e)}` : explain(e));
      setBusy(""); readLast();
      await reload();
    }
  }
  async function takeBack(done: string): Promise<void> {
    setBusy("Taking them back…");
    try { const r = await belongings.call("belongings.import.undo.v1", { import: done }); onClose(); await reload(); onSay(r.message); } catch (e) { setError(explain(e)); setBusy(""); }
  }

  const adds = problem ? 0 : add.length;
  const options = [{ value: "-1", label: "Not in this file" }, ...(open?.columns ?? []).map((c) => ({ value: String(c.at), label: c.name }))];
  /** A column holds one thing: choosing it for another takes it from the first. */
  const pick = (field: Column, column: number): void => setChosen({ ...Object.fromEntries(Object.entries(at).map(([k, v]) => [k, v === column ? -1 : v])), [field]: column });
  const priced = add.some((t) => t.given.price), placed = add.some((t) => t.given.place);
  const said = read && (read.noDay || read.noPrice) ? [read.noDay ? `${read.noDay} ${read.noDay === 1 ? "day" : "days"}` : "", read.noPrice ? `${read.noPrice} ${read.noPrice === 1 ? "price" : "prices"}` : ""].filter(Boolean).join(" and ") : "";
  return (
    <Dialog title="Import a list" width={540} onClose={onClose} sub="A CSV or .xlsx file from a spreadsheet or another app, or a file that Belongings exported. You see what it would add before anything changes." footer={
      <>
        <Button onClick={onClose}>{read && !adds ? "Close" : "Cancel"}</Button>
        {adds > 0 && <BusyButton kind="primary" busy={!!busy} busyLabel={busy} onClick={() => void run()}>{`Add ${things(adds)}`}</BusyButton>}
      </>
    }>
      <div class="bring-form">
        <BringFiles label="List of things" accept={`${TABLE_ACCEPT},.zip`} disabled={!!busy} buttonLabel={file ? "Choose another file" : "Choose file"} fileNames={file ? [file.name] : []}
          hint={file ? undefined : "One thing in each row, with a row of column names on top."} onFiles={(f) => void choose(f)} />
        <ErrorNote error={error || problem} />
        {open && !open.own && (
          <Disclosure key={file?.name} title="Which column is which" sub={read ? "Check this when something looks wrong below" : undefined} defaultOpen={!read}>
            <div class="bring-pair">{FIELDS.map(([f, label]) => <Select key={f} label={label} value={String(at[f] ?? -1)} options={f === "name" && at.name !== undefined && at.name >= 0 ? options.slice(1) : options} onChange={(v) => pick(f, Number(v))} />)}</div>
          </Disclosure>
        )}
        {read?.unclear && (
          <div>
            <span class="lbl" aria-hidden="true">Dates in this file</span>
            <Segmented kind="choice" label="Dates in this file" value={read.dayFirst ? "day" : "month"} items={[{ value: "day", label: "Day first" }, { value: "month", label: "Month first" }]} onChange={(v) => setDayFirst(v === "day")} />
            <p class="bring-hint">{`${read.unclear.text} is read as ${fullDate(read.unclear.day)}.`}</p>
          </div>
        )}
        {read && !problem && (
          <BringPreview message={add.length ? `${things(add.length)} to add${photos ? `, with ${photosWord(photos)}` : ""}.` : "Nothing to add."}
            head={["Name", ...(placed ? ["Place"] : []), ...(priced ? ["Price"] : [])]}
            sample={add.slice(0, SHOWN).map(({ given: g }) => [g.name, ...(placed ? [g.place ?? ""] : []), ...(priced ? [g.price ? sayMoney(toKept(g.price), currency) : ""] : [])])}
            notes={[
              add.length > SHOWN ? `And ${add.length - SHOWN} more.` : "",
              known ? `${things(known)} ${known === 1 ? "is already here, so it is" : "are already here, so they are"} not added again.` : "",
              said ? `${said} could not be read or did not fit, so ${(read.noDay + read.noPrice) === 1 ? "it is" : "they are"} left empty.${read.noPrice ? ` Prices here are in ${currency}.` : ""}` : "",
              missing ? `${photosWord(missing)} ${missing === 1 ? "is" : "are"} not in this file. To bring photos, choose the ZIP file that Belongings saved.` : "",
              read.behind.length ? `What does not come along: ${read.behind.slice(0, 8).join(", ")}${read.behind.length > 8 ? ` and ${read.behind.length - 8} more columns` : ""}.` : "",
              open?.unclosedAt ? `The file could be read only up to row ${open.unclosedAt}: a quotation mark there never closes.` : "",
            ]} left={read.left} />
        )}
        {(!file || error) && last && <LastImport what={things(last.things)} name={last.name} at={last.at} busy={!!busy} onTakeBack={() => void takeBack(last.id)} />}
      </div>
    </Dialog>
  );
}
