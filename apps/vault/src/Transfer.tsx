// The two cards behind More → "Import logins…" and "Export list…". The reading, planning and writing rules are in
// transferCore.ts; this file is the steps a person sees. A password read from a file lives in this component's state only
// between "here is what I found" and the end of the import, is never drawn, and is dropped when the app is hidden.
import { Banner, Button, IconButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { refusalMessage } from "./approval";
import type { Item } from "./core";
import { focusFell } from "./focus";
import { exportCsv, exportFileName, fileProblem, formatLabel, readLoginCsv, runImport, skipSummary, type ImportOutcome, type ImportPlan, type NewLogin, type Skipped } from "./transferCore";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const SHOWN_ROWS = 30;

/** Where each browser keeps its export, in its own words for the menus. */
const WHERE: [string, string][] = [
  ["Chrome", "open Google Password Manager, then Settings, then Download file next to Export passwords."],
  ["Edge", "open Settings, then Passwords, then the three dots and Export passwords."],
  ["Firefox", "open Passwords from the menu, then the three dots and Export passwords."],
  ["Safari or the Passwords app on a Mac", "in the File menu, choose Export, and passwords."],
];
function HowToExport() {
  return <details class="transfer-rows">
    <summary>How do I get this file?</summary>
    <ul>{WHERE.map(([browser, steps]) => <li key={browser}><b>{browser}</b>: {steps}</li>)}</ul>
  </details>;
}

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

type ImportStage = { step: "choose"; error?: string } | { step: "review"; plan: ImportPlan } | { step: "running"; done: number; of: number } | { step: "done"; outcome: Omit<ImportOutcome, "created">; reused: number };

export function ImportCard({ items, file, waitsFor, busyRef, hideSignal, create, onAdded, onClose }: {
  items: Item[];
  /** A file chosen before the card opened (the person brought it into Mini): read at once, as if chosen here. */
  file?: File | null;
  /** The name of such a file while the vault cannot be read yet. */
  waitsFor?: string;
  /** True while logins are being saved, so nothing else opens over them. */
  busyRef?: { current: boolean };
  /** Changes each time the app is hidden: a file waiting for review is dropped then. */
  hideSignal: number;
  create: (item: NewLogin) => Promise<{ id: string }>;
  /** Called once with what was saved; answers how many of them share a password with another login. */
  onAdded: (created: ImportOutcome["created"]) => Promise<number> | number;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<ImportStage>({ step: "choose" });
  const current = useRef(stage);
  current.current = stage;
  const reading = useRef(0);

  useEffect(() => {
    if (hideSignal > 0 && current.current.step === "review") { reading.current++; setStage({ step: "choose" }); }
  }, [hideSignal]);

  // Each step replaces the control that led to it, so focus moves to the new step: its file field, its Done, else the card.
  const card = useRef<HTMLElement>(null);
  const step = useRef(stage.step);
  useLayoutEffect(() => {
    if (step.current === stage.step) return;
    step.current = stage.step;
    if (focusFell()) (card.current?.querySelector<HTMLElement>(stage.step === "done" ? ".form-actions .btn" : "input") ?? card.current)?.focus({ preventScroll: true });
  }, [stage.step]);

  async function chosen(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await look(file);
    // The same file can be chosen again after a fix: clear the control so the next choice fires `change`.
    try { input.value = ""; } catch { /* some engines refuse; the control is redrawn anyway */ }
  }

  useEffect(() => { if (file && current.current.step !== "running") void look(file); }, [file]);

  async function look(file: File) {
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
    setStage(read.ok ? { step: "review", plan: read.plan } : { step: "choose", error: read.error });
  }

  async function run(plan: ImportPlan) {
    if (current.current.step !== "review") return;
    setStage({ step: "running", done: 0, of: plan.logins.length });
    const { created, ...outcome } = await runImport(plan, create, (done, of) => setStage({ step: "running", done, of }));
    let reused = 0;
    try { reused = await onAdded(created); } catch { /* the list is read again on the next refresh */ }
    setStage({ step: "done", outcome, reused });
  }

  const busy = stage.step === "running";
  if (busyRef) busyRef.current = busy;
  useEffect(() => () => { if (busyRef) busyRef.current = false; }, []);
  return <section ref={card} tabIndex={-1} class="create-card transfer-card" aria-labelledby="import-title" onKeyDown={e => { if (e.key === "Escape" && !busy) onClose(); }}>
    <div class="card-head">
      <h2 id="import-title">Import logins</h2>
      {!busy && <IconButton icon="x" label="Close import" onClick={onClose} />}
    </div>

    {/* One line per step, always there. Counting every login aloud ("Adding 7 of 200") would talk over everything else. */}
    <p class="sr-only" role="status">{stage.step === "review" ? stage.plan.logins.length ? `${count(stage.plan.logins.length, "login", "logins")} ready to import.${stage.plan.skipped.length ? ` ${count(stage.plan.skipped.length, "row", "rows")} will be skipped.` : ""}` : "Nothing to add from this file."
      : stage.step === "running" ? `Adding ${count(stage.of, "login", "logins")}…`
      : stage.step === "done" ? `Import finished. Added ${stage.outcome.added} of ${count(stage.outcome.total, "row", "rows")}.` : ""}</p>

    {stage.step === "choose" && waitsFor && <p class="transfer-text" role="status">Vault reads {waitsFor} as soon as it can open your vault.</p>}
    {stage.step === "choose" && !waitsFor && <>
      <p class="transfer-text">Choose the CSV file you exported from Chrome, Firefox, Bitwarden or 1Password. Vault shows what it found before anything is saved.</p>
      <label class="field">Password file<input type="file" accept=".csv,text/csv,text/plain" aria-invalid={!!stage.error} aria-describedby={stage.error ? "import-error" : undefined} onChange={e => void chosen(e)} /></label>
      {stage.error && <p id="import-error" class="error" role="alert">{stage.error}</p>}
      <HowToExport />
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

    {stage.step === "running" && <p class="transfer-lead">Adding {Math.min(stage.done + 1, stage.of)} of {stage.of}…</p>}

    {stage.step === "done" && <div>
      <p class="transfer-lead">Added {stage.outcome.added} of {count(stage.outcome.total, "row", "rows")}</p>
      {stage.outcome.stopped !== undefined && <p class="error" role="alert">The import stopped early. {refusalMessage(stage.outcome.stopped, "Check that the vault is unlocked and has room.")} Import the same file again to add the rest: logins already added are skipped.</p>}
      {stage.outcome.skipped.length > 0 && <>
        <p class="transfer-text">Skipped {stage.outcome.skipped.length}:</p>
        <SkipList skipped={stage.outcome.skipped} />
        <SkippedRows skipped={stage.outcome.skipped} />
      </>}
      {stage.outcome.withoutTotp.length > 0 && <p class="transfer-text">{count(stage.outcome.withoutTotp.length, "login was", "logins were")} saved without a 2FA setup key, because Mini could not read the key in the file: {stage.outcome.withoutTotp.slice(0, 10).join(", ")}{stage.outcome.withoutTotp.length > 10 ? " and more" : ""}.</p>}
      {stage.outcome.added > 0 && <p class="transfer-text">{stage.reused > 0
        ? `${stage.reused} of the added logins share a password with another one. They are marked “Reused password” in the list while Vault stays open.`
        : "None of the added logins share a password with each other."} Mini never hands saved passwords back to Vault, so logins saved earlier are not checked.</p>}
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

export function ExportCard({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const [result, setResult] = useState<{ ok: boolean; name: string; count: number } | null>(null);
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (result && focusFell()) card.current?.querySelector<HTMLElement>(".form-actions .btn")?.focus({ preventScroll: true });
  }, [result]);
  function exportNow() {
    const name = exportFileName();
    setResult({ ok: downloadText(name, exportCsv(items)), name, count: items.length });
  }
  return <section ref={card} tabIndex={-1} class="create-card transfer-card" aria-labelledby="export-title" onKeyDown={e => { if (e.key === "Escape") onClose(); }}>
    <div class="card-head">
      <h2 id="export-title">Export list</h2>
      <IconButton icon="x" label="Close export" onClick={onClose} />
    </div>
    {result ? <>
      {result.ok
        ? <p class="transfer-text" role="status">Mini was asked to save {count(result.count, "item", "items")} as {result.name}. Look for it in your downloads; if no file appears, this window could not save it. The file is not encrypted: keep it private and delete it when you are done.</p>
        : <p class="error" role="alert">Could not save the file from this window.</p>}
      <div class="form-actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </> : <>
      <Banner tone="warn" role="note" icon="warn" title="This file is not encrypted">Anyone who can open the file can read it. Keep it somewhere private and delete it when you are done.</Banner>
      <p class="transfer-text">The file lists the name, kind, site and username of your {count(items.length, "item", "items")}, as a CSV file a spreadsheet can open.</p>
      <p class="transfer-note">It does not hold passwords, keys, note text or 2FA setup keys. Mini keeps those inside the vault and never hands them to apps, so Vault cannot export them.</p>
      <div class="form-actions">
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" onClick={exportNow}>Export unencrypted file</Button>
      </div>
    </>}
  </section>;
}
