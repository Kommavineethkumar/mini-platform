// Bringing in a CSV file: choose it, see what would be added and what is left out and why, then one button. When a file can be
// read in two ways, the person chooses, and sees the result at once.
import { BusyButton, Button, Dialog, Disclosure, ErrorNote, FilePicker, LinkButton, Segmented } from "@mini/kit";
import { useGiven } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { useRef, useState } from "preact/hooks";
import { nameOf } from "./answers";
import type { FileChoices } from "./csv";
import { dayInWords, dayOf } from "./days";
import { entriesWord, knownWords } from "./importPlan";
import { type Desk, messageOf, signedOf, spending } from "./shared";
import { columnDecimals } from "@mini/sdk/view-money";
import type { PreviewOut } from "./worker";

/** Bank files are often in the old Windows encoding: when the text is not good UTF-8, it is read as that. */
async function textOf(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

const leftOutWords = (n: number): string => `${n} ${n === 1 ? "row is" : "rows are"} left out`;

export function ImportDialog({ desk, brought, onClose }: { desk: Desk; /** A file chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; onClose: () => void }) {
  const { money, today, setup } = desk;
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [choices, setChoices] = useState<FileChoices>({});
  const [preview, setPreview] = useState<PreviewOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const last = setup.lastImport;

  async function look(f: { name: string; text: string }, c: FileChoices): Promise<void> {
    const mine = ++asked.current;
    setChoices(c);
    setError(null);
    try {
      const p = await spending.call("spending.import.preview.v1", { text: f.text, ...c });
      if (mine === asked.current) setPreview(p);
    } catch (e) {
      if (mine === asked.current) { setPreview(null); setError(messageOf(e)); }
    }
  }
  async function choose(files: File[]): Promise<void> {
    const [f] = files;
    if (!f) return;
    const next = { name: f.name, text: await textOf(f) };
    setFile(next);
    setPreview(null);
    await look(next, {});
  }
  useGiven(brought, (files) => choose(files.map((f) => f.file)));
  async function run(): Promise<void> {
    if (!file) return;
    setBusy(true);
    try {
      const r = await spending.call("spending.import.v1", { text: file.text, name: file.name, ...choices });
      onClose();
      desk.tell(r.message, r.undo);
      await desk.refresh();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { desk.tell((await spending.call("spending.import.undo.v1", { id })).message); await desk.refresh(); } catch (e) { desk.fail(e); }
  }

  const adds = preview?.adds ?? 0, decimals = columnDecimals(preview?.sample.map((e) => signedOf(e, money)) ?? [], money.cash);
  return (
    <Dialog title="Import a file" width={480} typed={adds ? [file?.name, choices] : []} onClose={onClose} sub="A CSV file from your bank, or one that Spending exported. You see what it would add before anything changes." footer={
      <>
        <Button onClick={onClose}>{preview && !adds ? "Close" : "Cancel"}</Button>
        {adds > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void run()}>{`Add ${entriesWord(adds)}`}</BusyButton>}
      </>
    }>
      <div class="fields">
        <FilePicker ariaLabel="CSV file" accept=".csv,.txt,text/csv,text/plain" buttonLabel={file ? "Choose another file" : "Choose file"} fileNames={file ? [file.name] : []} onFiles={(f) => void choose(f)} />
        <ErrorNote error={error} />
        {file && preview?.dayExample && (
          <div class="choice">
            <span class="lbl" aria-hidden="true">Dates in this file</span>
            <Segmented kind="choice" label="Dates in this file" value={preview.dayFirst ? "day" : "month"} items={[{ value: "day", label: "Day first" }, { value: "month", label: "Month first" }]} onChange={(v) => void look(file, { ...choices, dayFirst: v === "day" })} />
            <p class="hint">{`${preview.dayExample.text} is read as ${dayInWords(preview.dayExample.date, today)}.`}</p>
          </div>
        )}
        {file && preview?.signsMixed && (
          <div class="choice">
            <span class="lbl" aria-hidden="true">Money spent in this file</span>
            <Segmented kind="choice" label="Money spent in this file" value={preview.spentHasMinus ? "minus" : "plain"} items={[{ value: "minus", label: "With a minus" }, { value: "plain", label: "Without a minus" }]} onChange={(v) => void look(file, { ...choices, spentHasMinus: v === "minus" })} />
          </div>
        )}
        <p class="sr-only" role="status">{preview ? `${preview.message}${preview.leftOut ? ` ${leftOutWords(preview.leftOut)}.` : ""}` : ""}</p>
        {preview && (
          <div class="found">
            <p><b>{preview.message}</b></p>
            {preview.sample.length > 0 && (
              <table class="sample">
                <caption class="sr-only">The first entries</caption>
                <tbody>{preview.sample.map((e, i) => <tr key={i}><td class="num">{dayInWords(e.date, today)}</td><td class="ell">{nameOf(e)}</td><td class="muted">{e.category}</td><td class="num">{money.column(signedOf(e, money), decimals)}</td></tr>)}</tbody>
              </table>
            )}
            {preview.newCategories.length > 0 && <p>{`${preview.newCategories.length === 1 ? "New category" : "New categories"}: ${preview.newCategories.join(", ")}.`}</p>}
            {preview.alreadyHere > 0 && <p>{knownWords(preview.alreadyHere)}</p>}
            {preview.leftOut > 0 && (
              <Disclosure title={leftOutWords(preview.leftOut)} sub={preview.leftReasons.join(" ")}>
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                <ul class="left" role="list">{preview.leftRows.map((r) => <li key={r.line}><span class="num muted">Row {r.line}</span> <span>{r.text || "(empty)"}</span> <span class="muted">{r.reason}</span></li>)}</ul>
                {preview.leftOut > preview.leftRows.length && <p class="hint">{`And ${preview.leftOut - preview.leftRows.length} more.`}</p>}
              </Disclosure>
            )}
          </div>
        )}
        {!file && last && (
          <p class="hint">{`Last import: ${entriesWord(last.count)} from ${last.name}, ${dayInWords(dayOf(new Date(last.at)), today)}. `}<LinkButton size="inline" onClick={() => void takeBack(last.id)}>Take them back</LinkButton></p>
        )}
      </div>
    </Dialog>
  );
}
