// "Import backup": choose the file, see what it would add and what is here already, then one button. The last import can be taken back here.
import { BringFiles } from "@mini/bring/drop";
import { readText } from "@mini/bring/text";
import { BusyButton, Button, Dialog, Disclosure, ErrorNote, LinkButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain, type Backup, type Row } from "./core";
import { BACKUP_BYTES_MAX, count, countWords, LISTS, none, partsOf, planBackup, readBackup, total, type BackupPlan, type Counts, type LastSaid, type ByList } from "./backupImport";
import "./importBackup.css";

const LEFT_SHOWN = 50;
const said = (e: unknown): string => (e instanceof Error && e.message ? e.message : explain(e));
const counts = (rows: ByList<readonly Row[]>): Counts => { const n = none(); for (const l of LISTS) count(n, l, rows[l]?.length ?? 0); return n; };

export function ImportBackup({ call, add, onDone, onClose }: {
  call: <T>(action: string, input?: object) => Promise<T>;
  /** Runs the import, a call for each part, with one note and one Undo. Answers how many parts were saved. */
  add: (steps: { action: string; input: object }[], note: string) => Promise<number>;
  /** An import was taken back: the words for it, after the lists are read again. */
  onDone: (words: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(""), [plan, setPlan] = useState<{ file: Backup; plan: BackupPlan } | null>(null);
  const [last, setLast] = useState<LastSaid | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const asked = useRef(0), working = useRef(false);
  useEffect(() => {
    let live = true;
    call<{ last: LastSaid | null }>("backup.last").then((r) => { if (live) setLast(r?.last ?? null); }, () => undefined);
    // Leaving the page forgets a file that is still being read.
    return () => { live = false; asked.current = -1; };
  }, []);

  async function choose(file: File): Promise<void> {
    if (working.current) return;
    const mine = ++asked.current;
    setName(file.name); setPlan(null); setError("");
    try {
      const backup = readBackup(await readText(file, BACKUP_BYTES_MAX));
      const here = await call<ByList<Row[]>>("backup.export");
      if (mine === asked.current) setPlan({ file: backup, plan: planBackup(backup, here) });
    } catch (e) { if (mine === asked.current) setError(said(e)); }
  }
  async function run(): Promise<void> {
    if (!plan || working.current) return;
    working.current = true;
    setBusy(true); setError("");
    const batch = crypto.randomUUID(), n = counts(plan.plan.adds), parts = partsOf(plan.file, plan.plan.adds);
    const saved = await add(parts.map((backup) => ({ action: "backup.import", input: { backup, batch, name } })), `Added ${countWords(n)}`).finally(() => { working.current = false; });
    if (asked.current < 0) return;
    if (saved === parts.length) { onClose(); return; }
    setBusy(false);
    setError(saved ? "Only a part of the backup was added. Choose it again to add the rest, or take back what came in." : "The backup was not added. Try again.");
  }
  async function takeBack(id: string): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(true); setError("");
    try {
      const r = await call<{ message: string }>("backup.undo", { id });
      onClose();
      await onDone(r.message);
    } catch (e) { setError(said(e)); setBusy(false); } finally { working.current = false; }
  }

  const adds = plan ? counts(plan.plan.adds) : none(), here = plan ? total(plan.plan.here) : 0, left = plan?.plan.left ?? [];
  const inFile = !plan ? "" : total(adds) ? `${countWords(adds)} to add.` : here ? "Everything in this backup is here already." : "There is nothing in this backup to add.";
  const some = plan ? [...plan.plan.adds.hours].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 4) : [];
  return (
    <Dialog title="Import a backup" width={460} onClose={onClose} sub="A file you made with “Save a backup”. You see what it would add before anything changes." footer={<>
      <Button onClick={onClose}>{plan && !total(adds) ? "Close" : "Cancel"}</Button>
      {total(adds) > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void run()}>{total(adds) === 1 ? "Add 1 record" : `Add ${total(adds).toLocaleString()} records`}</BusyButton>}
    </>}>
      <div class="cap-imp">
        {/* Always here: a line that comes with its words in it is not read out. */}
        <span class="sr-only" role="status">{inFile}</span>
        <BringFiles label="Capital backup" accept=".json,application/json" disabled={busy} fileNames={name ? [name] : []} buttonLabel={name ? "Choose another file" : "Choose file"} onFiles={(f) => { const one = f[0]; if (one) void choose(one.file); }} />
        <ErrorNote error={error} />
        {plan && <>
          <p><b>{inFile}</b></p>
          {some.length > 0 && <ul class="cap-imp-some">{some.map((r) => <li key={r.id}><span class="num quiet">{String(r.date ?? "")}</span><span dir="auto">{String(r.intention ?? "Untitled")}</span></li>)}</ul>}
          {total(adds) > 0 && here > 0 && <p class="quiet">{`${here === 1 ? "1 is here already and stays" : `${here.toLocaleString()} are here already and stay`} as ${here === 1 ? "it is" : "they are"}.`}</p>}
          {left.length > 0 && <Disclosure title={left.length === 1 ? "1 record is left out" : `${left.length.toLocaleString()} records are left out`}>
            <ul class="cap-imp-some">{left.slice(0, LEFT_SHOWN).map((l, i) => <li key={`${i}`}><span dir="auto">{l.text}</span><span class="quiet">{l.why}</span></li>)}</ul>
          </Disclosure>}
        </>}
        {!name && last && <p class="quiet">{`Last import: ${countWords(last.count)} from ${last.name || "a backup"}, ${new Date(last.at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}. `}<LinkButton size="inline" disabled={busy} onClick={() => void takeBack(last.id)}>Take them back</LinkButton></p>}
      </div>
    </Dialog>
  );
}
