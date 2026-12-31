// Bringing in a list: choose the file, see what would be added and what is left out and why, then one button.
import { BusyButton, Button, Checkbox, Dialog, Disclosure, ErrorNote, FilePicker, LinkButton, Segmented, Select } from "@mini/kit";
import { useGiven } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { readTableText, TABLE_ACCEPT } from "@mini/bring/sheet";
import { homeDates } from "@mini/types/region";
import { useEffect, useMemo, useState } from "preact/hooks";
import { bringIn, explain, watchread } from "./api";
import { readDay as dayIn } from "@mini/bring/day";
import { dateText, fullDate } from "./days";
import { endedIn, readList, type Said } from "./listFile";
import { KIND_WORD, type Row, STATE_WORD } from "./rows";
import { KINDS, Shelf, STATES, TITLES_MAX } from "./title";
import type { LastImport, Undo } from "./worker";

const SHOWN = 5, LEFT_SHOWN = 100, FILE_MAX = 10 * 1024 * 1024;
/** Whether people here write the day before the month. */
const dayFirstHere = (): boolean => { const parts = new Intl.DateTimeFormat(homeDates()).formatToParts(new Date(2026, 1, 3)).map((p) => p.type); return parts.indexOf("day") < parts.indexOf("month"); };
const titles = (n: number): string => `${n} ${n === 1 ? "title" : "titles"}`;

async function textOf(file: File): Promise<string> {
  if (file.size > FILE_MAX) throw new Error("This file is larger than 10 MB, so it is hardly a list of titles. Choose another one.");
  if (/\.(?:zip|numbers|ods)$/i.test(file.name)) throw new Error(/zip$/i.test(file.name) ? "This is a ZIP file. Open it first, then choose the CSV file inside." : "This is a spreadsheet of a kind Mini can’t read. Save it as CSV first, then choose that file.");
  return readTableText(file, FILE_MAX);
}

export function ImportDialog({ rows, today, brought, onSay, reload, onClose }: { rows: readonly Row[]; /** A file chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; today: string; onSay: (words: string, undo?: Undo | readonly Undo[] | null) => void; reload: () => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null), [said, setSaid] = useState<Said>({});
  const [last, setLast] = useState<LastImport | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const readLast = () => { watchread.call("watchread.import.last.v1", {}).then((r) => setLast(r.last), () => { /* the line is only an offer */ }); };
  useEffect(readLast, []);
  const read = useMemo(() => (file ? readList(file.text, file.name, { dayFirst: dayFirstHere(), ...said }, today) : null), [file, said, today]), list = read && !("help" in read) ? read : null;
  const fresh = useMemo(() => { const there = new Shelf(rows); return list?.items.filter((g) => !there.find(g)) ?? []; }, [list, rows]);
  const ended = useMemo(() => endedIn(rows, list?.items ?? []), [list, rows]), [mark, setMark] = useState(false), marks = mark ? ended : [];
  const undated = fresh.filter((g) => g.state === "finished" && !g.ended).length;
  const kept = fresh.reduce((n, g) => n + (g.thoughts?.length ?? 0), 0);
  const known = (list?.items.length ?? 0) - fresh.length, room = TITLES_MAX - rows.length;
  const help = read && "help" in read ? read.help : fresh.length > room ? `Watch and read holds up to ${TITLES_MAX} titles, and there is room for ${room} more. Choose a shorter list.` : "";

  async function choose([picked]: File[]) {
    if (!picked) return;
    setError(""); setFile(null); setSaid({});
    try { setFile({ name: picked.name, text: await textOf(picked) }); } catch (e) { setError(explain(e)); }
  }
  useGiven(brought, (files) => choose(files.map((f) => f.file)));
  async function run() {
    if (!file || busy) return;
    setBusy(true); setError("");
    let added = 0;
    const undo: Undo[] = [];
    try {
      const done = fresh.length ? await bringIn(file.name, fresh, (n) => { added = n; }) : { added: 0, undo: null };
      if (done.undo) undo.push(done.undo);
      let marked = 0;
      // One that was changed or deleted elsewhere in this moment does not keep the others from it.
      for (const { id, fields } of marks) try { const r = await watchread.call("watchread.update.v1", { id, ...fields }); marked++; if (r.undo) undo.push(r.undo); } catch { /* counted below */ }
      onClose(); await reload();
      onSay([done.added ? `Added ${titles(done.added)} from ${file.name}.` : "", marked ? `Marked ${titles(marked)} as finished.` : "", marked < marks.length ? `${titles(marks.length - marked)} could not be changed.` : ""].filter(Boolean).join(" "), undo);
    } catch (e) {
      setError(`${added ? `${titles(added)} ${added === 1 ? "was" : "were"} added, then it stopped. ` : ""}${explain(e)}`);
      setBusy(false); readLast(); await reload();
    }
  }
  async function takeBack(done: string) {
    setBusy(true);
    try { const { message } = await watchread.call("watchread.import.undo.v1", { import: done }); onClose(); await reload(); onSay(message); } catch (e) { setError(explain(e)); setBusy(false); }
  }

  const adds = help ? 0 : fresh.length, does = help ? 0 : adds + marks.length;
  return (
    <Dialog title="Import a list" sub="A file from Goodreads, Letterboxd, a spreadsheet (CSV or .xlsx), or this app. You see what it adds before anything changes." width={540} onClose={onClose}
      footer={<><Button onClick={onClose}>{list && !does ? "Close" : "Cancel"}</Button>{does > 0 && <BusyButton kind="primary" busy={busy} busyLabel={adds ? "Adding…" : "Saving…"} onClick={() => void run()}>{adds ? `Add ${titles(adds)}` : `Mark ${titles(marks.length)}`}</BusyButton>}</>}>
      <div class="wr-form">
        <FilePicker label="File" accept={TABLE_ACCEPT} disabled={busy} buttonLabel={file ? "Choose another file" : "Choose file"} fileNames={file ? [file.name] : []} onFiles={(f) => void choose(f)}
          hint={file ? undefined : "One title in each row, with column names on top. To add a list you can copy, paste it into “Add title” instead."} />
        <ErrorNote error={error || help} />
        {list && !help && <>
          {(list.asks.kind || list.asks.state) && <div class="wr-pair">
            {list.asks.kind && <Select label="These are" value={list.kind} onChange={(kind) => setSaid((s) => ({ ...s, kind }))} options={KINDS.map((k) => ({ value: k, label: KIND_WORD[k].many }))} />}
            {list.asks.state && <div class="wr-field"><span class="lbl">Put them under</span><Segmented kind="choice" label="Put them under" value={list.state} onChange={(state) => setSaid((s) => ({ ...s, state }))} items={STATES.filter((s) => s !== "underway").map((s) => ({ value: s, label: STATE_WORD[s] }))} /></div>}
          </div>}
          {list.unsure && <div class="wr-field"><span class="lbl" aria-hidden="true">Dates in this file</span><Segmented kind="choice" label="Dates in this file" value={list.unsure.dayFirst ? "day" : "month"} onChange={(v) => setSaid((s) => ({ ...s, dayFirst: v === "day" }))} items={[{ value: "day", label: "Day first" }, { value: "month", label: "Month first" }]} />
            <p class="hint">{`${list.unsure.text} is read as ${fullDate(dayIn(list.unsure.text, !!list.unsure.dayFirst) ?? today)}.`}</p></div>}
          <div class="wr-found">
            <p role="status"><b>{adds ? `${titles(adds)} to add.` : "Nothing to add."}</b></p>
            {adds > 0 && <table class="wr-sample">
              <thead><tr><th scope="col">Title</th><th scope="col">Kind</th><th scope="col">Goes to</th></tr></thead>
              <tbody>{fresh.slice(0, SHOWN).map((g, i) => <tr key={i}><td dir="auto">{g.name}</td><td>{KIND_WORD[g.kind].one}</td><td>{g.stopped ? "Stopped halfway" : g.ended ? `Finished ${dateText(g.ended, today)}` : STATE_WORD[g.state ?? "waiting"]}</td></tr>)}</tbody>
            </table>}
            {adds > SHOWN && <p class="muted">{`And ${adds - SHOWN} more.`}</p>}
            {kept > 0 && adds > 0 && <p>{`${kept === 1 ? "1 thought or line" : `${kept} thoughts and lines`} you kept ${kept === 1 ? "comes" : "come"} along.`}</p>}
            {known > 0 && <p>{`${titles(known)} ${known === 1 ? "is already here, so it is" : "are already here, so they are"} not added again.`}</p>}
            {ended.length > 0 && <Checkbox checked={mark} disabled={busy} onChange={setMark} label={ended.length === 1 ? `Mark ${ended[0]?.name ?? ""} as finished` : `Mark ${titles(ended.length)} here as finished`} sub={ended.length === 1 ? "It is finished in this file and not in your list." : `They are finished in this file and not in your list: ${ended.slice(0, 3).map((e) => e.name).join(", ")}${ended.length > 3 ? ` and ${ended.length - 3} more` : ""}.`} />}
            {undated > 0 && <p>{`${titles(undated)} you finished ${undated === 1 ? "has" : "have"} no day in this file, so ${undated === 1 ? "it stands" : "they stand"} at the end of “${STATE_WORD.finished}”.`}</p>}
            {list.notes.map((n) => <p key={n}>{n}</p>)}
            {list.left.length > 0 && <Disclosure title={list.left.length === 1 ? "1 row could not be read" : `${list.left.length} rows could not be read`}>
              <ul class="wr-left">{list.left.slice(0, LEFT_SHOWN).map((l) => <li key={l.line}><span class="num muted">{`Row ${l.line}`}</span> <span dir="auto">{l.text}</span> <span class="muted">{l.why}.</span></li>)}</ul>
              {list.left.length > LEFT_SHOWN && <p class="muted">{`And ${list.left.length - LEFT_SHOWN} more.`}</p>}
            </Disclosure>}
          </div>
        </>}
        {!file && last && <p class="hint">{`Last time: ${titles(last.count)} from ${last.name}, ${dateText(last.on, today)}. `}<LinkButton size="inline" disabled={busy} onClick={() => void takeBack(last.id)}>Take them back</LinkButton></p>}
      </div>
    </Dialog>
  );
}
