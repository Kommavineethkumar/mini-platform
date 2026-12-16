// The two cards behind More → "Import logins…" and "Export…". The reading, planning and writing rules are in
// transferCore.ts; this file is the steps a person sees. A password read from a file lives in this component's state only
// between "here is what I found" and the end of the import, is never drawn, and is dropped when the app is hidden.
// An export with passwords is not made here: Mini writes that file itself after asking the person, and this card only
// learns the file's name and how many logins it holds.
import { Banner, Button, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { refusalMessage } from "./approval";
import type { Item } from "./core";
import { exportCsv, exportFileName, fileProblem, formatLabel, readLoginCsv, runImport, skipSummary, type ImportOutcome, type ImportPlan, type NewLogin, type Skipped } from "./transferCore";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const SHOWN_ROWS = 30;

/** Which rows were left out, by line of the file and name. Folded: most people only need the counts above it. */
function SkippedRows({ skipped }: { skipped: Skipped[] }) {
  const named = skipped.filter(s => s.reason !== "unreadable");
  if (!named.length) return null;
  return <details class="transfer-rows">
    <summary>Which rows</summary>
    <ul>
      {named.slice(0, SHOWN_ROWS).map(s => <li key={`${s.line}-${s.reason}`}>Line {s.line}{s.label ? `: ${s.label}` : ""}</li>)}
      {named.length > SHOWN_ROWS && <li>and {named.length - SHOWN_ROWS} more</li>}
    </ul>
  </details>;
}

function SkipList({ skipped }: { skipped: Skipped[] }) {
  return <ul class="transfer-list">{skipSummary(skipped).map(s => <li key={s.reason}>{s.text}</li>)}</ul>;
}

type ImportStage = { step: "choose"; error?: string } | { step: "review"; plan: ImportPlan } | { step: "running"; done: number; of: number } | { step: "done"; outcome: Omit<ImportOutcome, "created">; reused: number | null };

export function ImportCard({ items, hideSignal, create, onAdded, onClose }: {
  items: Item[];
  /** Changes each time the app is hidden: a file waiting for review is dropped then. */
  hideSignal: number;
  create: (item: NewLogin) => Promise<{ id: string }>;
  /** Called once with the ids of what was saved; answers how many of them share a password with another login, or null when Mini could not say. */
  onAdded: (created: string[]) => Promise<number | null> | number | null;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<ImportStage>({ step: "choose" });
  const current = useRef(stage);
  current.current = stage;
  const reading = useRef(0);

  useEffect(() => {
    if (hideSignal > 0 && current.current.step === "review") { reading.current++; setStage({ step: "choose" }); }
  }, [hideSignal]);

  async function chosen(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const id = ++reading.current;
    const problem = fileProblem(file.name, file.size);
    if (problem) { setStage({ step: "choose", error: problem }); return; }
    let read: ReturnType<typeof readLoginCsv>;
    try {
      const bytes = await file.arrayBuffer();
      let text: string | null = null;
      // Strict: a file in another encoding is refused, not imported with letters of its passwords replaced.
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* refused below */ }
      read = text === null
        ? { ok: false, error: "This file is not UTF-8 text, so its passwords could be read wrongly. Save it as UTF-8 and choose it again." }
        : readLoginCsv(text, items);
    } catch {
      read = { ok: false, error: "This file could not be read. Check that it is still there and try again." };
    }
    if (id !== reading.current) return;
    // The same file can be chosen again after a fix: clear the control so the next choice fires `change`.
    try { input.value = ""; } catch { /* some engines refuse; the control is redrawn anyway */ }
    setStage(read.ok ? { step: "review", plan: read.plan } : { step: "choose", error: read.error });
  }

  async function run(plan: ImportPlan) {
    if (current.current.step !== "review") return;
    setStage({ step: "running", done: 0, of: plan.logins.length });
    const { created, ...outcome } = await runImport(plan, create, (done, of) => setStage({ step: "running", done, of }));
    let reused: number | null = null;
    try { reused = await onAdded(created); } catch { /* the list is read again on the next refresh */ }
    setStage({ step: "done", outcome, reused });
  }

  const busy = stage.step === "running";
  return <section class="create-card transfer-card" aria-labelledby="import-title" onKeyDown={e => { if (e.key === "Escape" && !busy) onClose(); }}>
    <div class="card-head">
      <h2 id="import-title">Import logins</h2>
      {!busy && <IconButton icon="x" label="Close import" onClick={onClose} />}
    </div>

    {stage.step === "choose" && <>
      <p class="transfer-text">Choose the CSV file you exported from Chrome, Firefox, Bitwarden or 1Password. Vault shows what it found before anything is saved.</p>
      <label class="field">Password file<input type="file" accept=".csv,text/csv,text/plain" onChange={e => void chosen(e)} /></label>
      {stage.error && <p class="error" role="alert">{stage.error}</p>}
    </>}

    {stage.step === "review" && <>
      <p class="transfer-lead">{stage.plan.logins.length ? `${count(stage.plan.logins.length, "login", "logins")} to add, from ${formatLabel(stage.plan.format)}` : "Nothing to add from this file"}</p>
      {stage.plan.skipped.length > 0 && <>
        <p class="transfer-text">{count(stage.plan.skipped.length, "row", "rows")} will be skipped:</p>
        <SkipList skipped={stage.plan.skipped} />
        <SkippedRows skipped={stage.plan.skipped} />
      </>}
      <p class="transfer-note">Mini never hands saved passwords back to Vault, so a login counts as already in your vault when its site and username match.</p>
      <div class="form-actions">
        <Button kind="ghost" onClick={() => setStage({ step: "choose" })}>Choose another file</Button>
        {stage.plan.logins.length > 0 && <Button kind="primary" onClick={() => void run(stage.plan)}>{`Import ${count(stage.plan.logins.length, "login", "logins")}`}</Button>}
      </div>
    </>}

    {stage.step === "running" && <p class="transfer-lead" role="status" aria-live="polite">Adding {Math.min(stage.done + 1, stage.of)} of {stage.of}…</p>}

    {stage.step === "done" && <div role="status">
      <p class="transfer-lead">Added {stage.outcome.added} of {count(stage.outcome.total, "row", "rows")}</p>
      {stage.outcome.stopped !== undefined && <p class="error" role="alert">The import stopped early. {refusalMessage(stage.outcome.stopped, "Check that the vault is unlocked and has room.")} Import the same file again to add the rest: logins already added are skipped.</p>}
      {stage.outcome.skipped.length > 0 && <>
        <p class="transfer-text">Skipped {stage.outcome.skipped.length}:</p>
        <SkipList skipped={stage.outcome.skipped} />
        <SkippedRows skipped={stage.outcome.skipped} />
      </>}
      {stage.outcome.withoutTotp.length > 0 && <p class="transfer-text">{count(stage.outcome.withoutTotp.length, "login was", "logins were")} saved without a 2FA setup key, because Mini could not read the key in the file: {stage.outcome.withoutTotp.slice(0, 10).join(", ")}{stage.outcome.withoutTotp.length > 10 ? " and more" : ""}.</p>}
      {stage.outcome.added > 0 && stage.reused !== null && <p class="transfer-text">{stage.reused > 0
        ? `${count(stage.reused, "of the added logins shares", "of the added logins share")} a password with another login in your vault. Look for “Reused password” in the list.`
        : "None of the added logins share a password with another login in your vault."} Mini compares the passwords inside the vault; Vault never sees them.</p>}
      <p class="transfer-note">The CSV file still holds your passwords in plain text. Delete it once you have checked the import.</p>
      <div class="form-actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </div>}
  </section>;
}

/** Hand the person a text file to save. False when this frame cannot. */
function downloadText(name: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/** What Mini says after it wrote an export with passwords: the file's name, its folder and how many logins. */
export interface LoginExport { count: number; fileName: string; folder: string }
type ExportResult = { what: "list"; ok: boolean; name: string; count: number } | { what: "logins"; done: LoginExport } | { what: "logins"; error: string };

export function ExportCard({ items, exportLogins, onClose }: {
  items: Item[];
  /** Asks Mini to write every login with its password to a file. Mini asks the person first, every time. */
  exportLogins: () => Promise<LoginExport>;
  onClose: () => void;
}) {
  const logins = items.filter(item => item.kind === "login").length;
  const [withPasswords, setWithPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);
  function exportList() {
    const name = exportFileName();
    setResult({ what: "list", ok: downloadText(name, exportCsv(items)), name, count: items.length });
  }
  async function exportWithPasswords() {
    if (busy) return;
    setBusy(true);
    try {
      setResult({ what: "logins", done: await exportLogins() });
    } catch (error) {
      const said = error instanceof Error && error.message ? ` Mini said: ${error.message}` : "";
      setResult({ what: "logins", error: refusalMessage(error, `Mini did not export your logins. No file was written.${said}`) });
    } finally { setBusy(false); }
  }
  return <section class="create-card transfer-card" aria-labelledby="export-title" onKeyDown={e => { if (e.key === "Escape" && !busy) onClose(); }}>
    <div class="card-head">
      <h2 id="export-title">Export</h2>
      {!busy && <IconButton icon="x" label="Close export" onClick={onClose} />}
    </div>
    {result ? <>
      {result.what === "list" && (result.ok
        ? <p class="transfer-text" role="status">Mini was asked to save {count(result.count, "item", "items")} as {result.name}. Look for it in your downloads; if no file appears, this window could not save it. The file is not encrypted: keep it private and delete it when you are done.</p>
        : <p class="error" role="alert">Could not save the file from this window.</p>)}
      {result.what === "logins" && ("done" in result
        ? <div role="status">
          <p class="transfer-lead">Mini saved {count(result.done.count, "login", "logins")} with {result.done.count === 1 ? "its password" : "their passwords"}</p>
          <p class="transfer-text">The file is {result.done.fileName}, in {result.done.folder}. It is not encrypted: anyone who can open it can read every password. Delete it as soon as you are done.</p>
          <p class="transfer-note">Vault can import this file again. A value that starts with = + - @ or an apostrophe has an apostrophe in front, so a spreadsheet does not run it; Vault takes it off on import, and other apps may not.</p>
        </div>
        : <p class="error" role="alert">{result.error}</p>)}
      <div class="form-actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </> : <>
      <Banner tone="warn" role="note" icon="warn" title="This file is not encrypted">Anyone who can open the file can read it. Keep it somewhere private and delete it when you are done.</Banner>
      {logins > 0 && <fieldset class="transfer-choice">
        <legend class="sr-only">What to export</legend>
        <label><input type="radio" name="export-what" checked={!withPasswords} disabled={busy} onChange={() => setWithPasswords(false)} /><span>List only, no passwords</span></label>
        <label><input type="radio" name="export-what" checked={withPasswords} disabled={busy} onChange={() => setWithPasswords(true)} /><span>Logins with passwords</span></label>
      </fieldset>}
      {withPasswords ? <>
        <p class="transfer-text">Mini writes your {count(logins, "login", "logins")} with {logins === 1 ? "its password" : "their passwords"}, 2FA setup keys and notes to a CSV file in your Downloads folder. API keys and secure notes are not in it.</p>
        <p class="transfer-note">Mini asks you first, every time, and writes the file itself: Vault never sees the passwords.</p>
      </> : <>
        <p class="transfer-text">The file lists the name, kind, site and username of your {count(items.length, "item", "items")}, as a CSV file a spreadsheet can open.</p>
        <p class="transfer-note">It does not hold passwords, keys, note text or 2FA setup keys.</p>
      </>}
      {busy && <p class="transfer-text" role="status" aria-live="polite">Waiting for your answer in Mini. Open Requests in Mini and choose Allow once.</p>}
      <div class="form-actions">
        <Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        {withPasswords
          ? <Button kind="primary" disabled={busy} onClick={() => void exportWithPasswords()}>Export logins with passwords</Button>
          : <Button kind="primary" onClick={exportList}>Export unencrypted file</Button>}
      </div>
    </>}
  </section>;
}
