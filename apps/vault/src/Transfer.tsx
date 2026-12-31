// The two cards behind More → "Import…" and "Save a list without passwords…". The reading, planning and writing rules are in
// transferCore.ts; this file is the steps a person sees. A password read from a file lives in this component's state only
// between "here is what I found" and the end of the import, is never drawn, and is dropped when the app is hidden.
import { BringFiles, type BroughtFile } from "@mini/bring/drop";
import { saveCsv } from "@mini/bring/save";
import { Banner, Button, IconButton, LinkButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { refusalMessage } from "./approval";
import type { Item } from "./core";
import { focusFell } from "./focus";
import { addMade, importWords, type LastImport, newImport, sortOut, takeBack, takenBackWords } from "./importUndo";
import { exportCsv, exportFileName, fileProblem, formatLabel, itemWords, readLoginFile, runImport, skipSummary, type ImportOutcome, type ImportPlan, type Made, type NewItem, type Skipped } from "./transferCore";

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
function SkippedRows({ skipped, word }: { skipped: Skipped[]; word: ImportPlan["word"] }) {
  const named = skipped.filter(s => s.reason !== "unreadable");
  if (!named.length) return null;
  return <details class="transfer-rows">
    <summary>{`Which ${word}s`}</summary>
    <ul>
      {named.slice(0, SHOWN_ROWS).map(s => <li key={`${s.line}-${s.reason}`}>{word === "row" ? "Line" : "Item"} {s.line}{s.label ? `: ${s.label}` : ""}</li>)}
      {named.length > SHOWN_ROWS && <li>and {named.length - SHOWN_ROWS} more</li>}
    </ul>
  </details>;
}

function SkipList({ skipped, word }: { skipped: Skipped[]; word: ImportPlan["word"] }) {
  return <ul class="transfer-list">{skipSummary(skipped, word).map(s => <li key={s.reason}>{s.text}</li>)}</ul>;
}

type ImportStage =
  | { step: "choose"; error?: string; letGo?: boolean }
  | { step: "review"; plan: ImportPlan }
  | { step: "running"; done: number; of: number }
  | { step: "done"; outcome: Omit<ImportOutcome, "created">; reused: number }
  | { step: "ask"; same: number; changed: number }
  | { step: "undoing"; done: number; of: number }
  | { step: "undone"; words: string; stopped?: unknown };

/** What the take-back needs from the app: the vault as it is now, and the one record it keeps. */
export interface ImportUndo {
  load: () => Promise<LastImport | null>;
  /** Null forgets it. Storage that refuses only costs the later take-back, so this never fails the import. */
  save: (last: LastImport | null) => Promise<void>;
  /** The vault read now. Throws when it is locked. */
  items: () => Promise<Item[]>;
  remove: (id: string) => Promise<unknown>;
  /** The list on screen and the reused-password marks follow. */
  removed: (ids: string[]) => Promise<void>;
}
/** The record is written after the first item and then at most this often, so a window that closes half way still leaves a way back. */
const SAVE_EVERY_MS = 1000;

const kindsWord = (words: string[]): string => words.join(" and ").replace(/^./, (c) => c.toUpperCase());

export function ImportCard({ items, file, waitsFor, busyRef, hideSignal, create, tag, onAdded, onClose, undo }: {
  items: Item[];
  /** A file chosen before the card opened (the person brought it into Mini): read at once, as if chosen here. */
  file?: File | null;
  /** The name of such a file while the vault cannot be read yet. */
  waitsFor?: string;
  /** True while logins are being saved, so nothing else opens over them. */
  busyRef?: { current: boolean };
  /** Changes each time the app is hidden: a file waiting for review is dropped then. */
  hideSignal: number;
  create: (item: NewItem) => Promise<Made>;
  /** Put a tag on what was just added: a folder of the file. */
  tag: (ids: string[], name: string) => Promise<unknown>;
  /** Called once with what was saved; answers how many of them share a password with another login. */
  onAdded: (created: ImportOutcome["created"]) => Promise<number> | number;
  onClose: () => void;
  undo: ImportUndo;
}) {
  const [stage, setStage] = useState<ImportStage>({ step: "choose" });
  const current = useRef(stage);
  current.current = stage;
  const reading = useRef(0);
  const [last, setLast] = useState<LastImport | null>(null);
  const lastNow = useRef(last);
  const keepLast = (next: LastImport | null) => { lastNow.current = next; setLast(next); };
  useEffect(() => {
    let live = true;
    // An import that finished before this answer came is the newer one.
    void undo.load().then(was => { if (live && !lastNow.current) keepLast(was); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (hideSignal > 0 && current.current.step === "review") { reading.current++; setStage({ step: "choose", letGo: true }); }
  }, [hideSignal]);

  // Each step replaces the control that led to it, so focus moves to the new step: its file button, its Done, else the card.
  const card = useRef<HTMLElement>(null);
  const step = useRef(stage.step);
  useLayoutEffect(() => {
    if (step.current === stage.step) return;
    step.current = stage.step;
    if (focusFell()) (card.current?.querySelector<HTMLElement>(stage.step === "choose" ? ".bring-drop button" : ".form-actions .btn") ?? card.current)?.focus({ preventScroll: true });
  }, [stage.step]);

  useEffect(() => { if (file && current.current.step !== "running" && current.current.step !== "undoing") void look(file); }, [file]);
  const chosen = async ([brought]: BroughtFile[]) => { if (brought) await look(brought.file); };

  async function look(file: File) {
    const id = ++reading.current;
    const problem = fileProblem(file.name, file.size);
    if (problem) { setStage({ step: "choose", error: problem }); return; }
    let read: ReturnType<typeof readLoginFile>;
    try {
      const bytes = await file.arrayBuffer();
      let text: string | null = null;
      // Strict: a file in another encoding is refused, not imported with letters of its passwords replaced.
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* refused below */ }
      read = text === null
        ? { ok: false, error: "This file is not UTF-8 text, so its passwords could be read wrongly. Save it as UTF-8 and choose it again." }
        : readLoginFile(text, items);
    } catch {
      read = { ok: false, error: "This file could not be read. Check that it is still there and try again." };
    }
    if (id !== reading.current) return;
    setStage(read.ok ? { step: "review", plan: read.plan } : { step: "choose", error: read.error });
  }

  async function run(plan: ImportPlan) {
    if (current.current.step !== "review") return;
    setStage({ step: "running", done: 0, of: plan.logins.length + plan.notes.length });
    const record = newImport(formatLabel(plan.format));
    let keptAt = Number.NEGATIVE_INFINITY, keeping: Promise<void> = Promise.resolve(), writing = false;
    const { created, ...outcome } = await runImport(plan, create, (done, of) => setStage({ step: "running", done, of }), (made, kind) => {
      addMade(record, made, kind);
      if (writing || Date.now() - keptAt < SAVE_EVERY_MS) return;
      keptAt = Date.now();
      writing = true;
      keeping = undo.save(record).finally(() => { writing = false; });
    }, tag);
    // One write at a time: an earlier one that is slow must not land on top of the whole record.
    await keeping;
    if (record.items.length) { await undo.save(record); keepLast(record); }
    let reused = 0;
    try { reused = await onAdded(created); } catch { /* the list is read again on the next refresh */ }
    setStage({ step: "done", outcome, reused });
  }

  const refused = (error: unknown): string => refusalMessage(error, "Check that the vault is unlocked and try again.");

  async function askBack() {
    if (!last) return;
    try {
      const { same, changed } = sortOut(last, await undo.items());
      if (same.length) { setStage({ step: "ask", same: same.length, changed }); return; }
      await undo.save(null);
      keepLast(null);
      setStage({ step: "undone", words: changed ? takenBackWords({ removed: [], changed }) : "Everything from that import is gone already." });
    } catch (error) {
      setStage({ step: "undone", words: takenBackWords({ removed: [], changed: 0 }), stopped: error });
    }
  }

  async function goBack() {
    if (!last || current.current.step !== "ask") return;
    setStage({ step: "undoing", done: 0, of: current.current.same });
    try {
      const result = await takeBack(last, await undo.items(), undo.remove, (done, of) => setStage({ step: "undoing", done, of }));
      await undo.removed(result.removed);
      // After a stop the record stays, so the rest can still be taken back.
      if (result.stopped === undefined) { await undo.save(null); keepLast(null); }
      setStage({ step: "undone", words: takenBackWords(result), ...(result.stopped === undefined ? {} : { stopped: result.stopped }) });
    } catch (error) {
      setStage({ step: "undone", words: takenBackWords({ removed: [], changed: 0 }), stopped: error });
    }
  }

  const busy = stage.step === "running" || stage.step === "undoing";
  if (busyRef) busyRef.current = busy;
  useEffect(() => () => { if (busyRef) busyRef.current = false; }, []);
  const plan = stage.step === "review" ? stage.plan : null;
  const adds = plan ? plan.logins.length + plan.notes.length : 0;
  return <section ref={card} tabIndex={-1} class="create-card transfer-card" aria-labelledby="import-title" onKeyDown={e => { if (e.key === "Escape" && !busy) onClose(); }}>
    <div class="card-head">
      <h2 id="import-title">Import</h2>
      {!busy && <IconButton icon="x" label="Close import" onClick={onClose} />}
    </div>

    {/* One line per step, always there. Counting every login aloud ("Adding 7 of 200") would talk over everything else. */}
    <p class="sr-only" role="status">{plan ? adds ? `${itemWords(plan.logins.length, plan.notes.length)} ready to import.${plan.skipped.length ? ` ${count(plan.skipped.length, plan.word, `${plan.word}s`)} will be skipped.` : ""}` : "Nothing to add from this file."
      : stage.step === "running" ? `Adding ${count(stage.of, "item", "items")}…`
      : stage.step === "done" ? `Import finished. Added ${stage.outcome.added} of ${count(stage.outcome.total, stage.outcome.word, `${stage.outcome.word}s`)}.`
      : stage.step === "undoing" ? `Taking back ${count(stage.of, "item", "items")}…`
      : stage.step === "undone" ? stage.words : ""}</p>

    {stage.step === "choose" && waitsFor && <p class="transfer-text" role="status">Vault reads {waitsFor} as soon as it can open your vault.</p>}
    {stage.step === "choose" && !waitsFor && <>
      <p class="transfer-text">Choose the file your browser or password manager exported. Vault shows what it found before anything is saved.</p>
      <BringFiles label="Password file" accept=".csv,.txt,.tsv,.json,text/csv,text/plain,application/json" onFiles={files => void chosen(files)}
        hint="CSV from Chrome, Edge, Firefox, Safari, Apple Passwords, 1Password, Bitwarden, LastPass, Dashlane, KeePass, Proton Pass or NordPass, or JSON from Bitwarden." />
      {stage.letGo && <p class="transfer-text" role="status">Vault was hidden, so it let go of the file and the passwords in it. Nothing was added. Choose the file again to go on.</p>}
      {stage.error && <p class="error" role="alert">{stage.error}</p>}
      <HowToExport />
      {last && <p class="transfer-note">{`Last import: ${importWords(last)}. `}<LinkButton size="inline" onClick={() => void askBack()}>Take them back</LinkButton></p>}
    </>}

    {plan && <>
      <p class="transfer-lead">{adds ? `${itemWords(plan.logins.length, plan.notes.length)} to add, from ${formatLabel(plan.format)}` : "Nothing to add from this file"}</p>
      {plan.skipped.length > 0 && <>
        <p class="transfer-text">{count(plan.skipped.length, plan.word, `${plan.word}s`)} will be skipped:</p>
        <SkipList skipped={plan.skipped} word={plan.word} />
        <SkippedRows skipped={plan.skipped} word={plan.word} />
      </>}
      {plan.extrasInNotes > 0 && <p class="transfer-text">{`${count(plan.extrasInNotes, "login has", "logins have")} extra addresses, sign-in names or fields. Vault keeps them in the login's notes.`}</p>}
      {plan.madeNotes > 0 && <p class="transfer-text">{plan.madeNotes === 1 ? `1 ${plan.word} without a site or a password, such as a card or a door code, comes as a secure note. You can read it in Settings.` : `${plan.madeNotes} ${plan.word}s without a site or a password, such as cards and door codes, come as secure notes. You can read them in Settings.`}</p>}
      {plan.tags.length > 0 && <p class="transfer-text">{plan.tags.length === 1 ? `The folder or tag “${plan.tags[0]}” comes along as a tag.` : `${plan.tags.length} folders or tags come along as tags.`}</p>}
      {plan.leftBehind.length > 0 && <p class="transfer-text">{`${kindsWord(plan.leftBehind)} do not come along.`}</p>}
      {items.length > 0 && <p class="transfer-note">A login counts as already in your vault when its site and username match.</p>}
      <div class="form-actions">
        <Button kind="ghost" onClick={() => setStage({ step: "choose" })}>Choose another file</Button>
        {adds > 0 && <Button kind="primary" onClick={() => void run(plan)}>{`Add ${plan.logins.length && plan.notes.length ? count(adds, "item", "items") : itemWords(plan.logins.length, plan.notes.length)}`}</Button>}
      </div>
    </>}

    {stage.step === "running" && <p class="transfer-lead">Adding {Math.min(stage.done + 1, stage.of)} of {stage.of}…</p>}

    {stage.step === "done" && <div>
      <p class="transfer-lead">Added {stage.outcome.added} of {count(stage.outcome.total, stage.outcome.word, `${stage.outcome.word}s`)}</p>
      {stage.outcome.stopped !== undefined && <p class="error" role="alert">The import stopped early. {refusalMessage(stage.outcome.stopped, "Check that the vault is unlocked and has room.")} Import the same file again to add the rest: what was already added is skipped.</p>}
      {stage.outcome.skipped.length > 0 && <>
        <p class="transfer-text">Skipped {stage.outcome.skipped.length}:</p>
        <SkipList skipped={stage.outcome.skipped} word={stage.outcome.word} />
        <SkippedRows skipped={stage.outcome.skipped} word={stage.outcome.word} />
      </>}
      {stage.outcome.withoutTotp.length > 0 && <p class="transfer-text">{count(stage.outcome.withoutTotp.length, "login was", "logins were")} saved without a 2FA setup key, because Mini could not read the key in the file: {stage.outcome.withoutTotp.slice(0, 10).join(", ")}{stage.outcome.withoutTotp.length > 10 ? " and more" : ""}.</p>}
      {stage.outcome.withoutTags > 0 && <p class="transfer-text">{`${count(stage.outcome.withoutTags, "item was", "items were")} saved without the tag of ${stage.outcome.withoutTags === 1 ? "its" : "their"} folder, because Mini could not add it.`}</p>}
      {stage.outcome.added > 0 && (last?.logins ?? 0) > 0 && <p class="transfer-text">{stage.reused > 0
        ? `${stage.reused} of the added logins share a password with another one. They are marked “Reused password” in the list while Vault stays open.`
        : "None of the added logins share a password with each other."}{items.length > stage.outcome.added && " Logins you saved earlier are not checked, because Vault can't read their passwords."}</p>}
      <Banner tone="warn" role="note" icon="warn" title="Delete the file yourself">It still holds your passwords, and anyone who opens it can read them. Mini can't delete it from here. Check the import first, then delete the file and empty the trash.</Banner>
      <div class="form-actions">
        {last && stage.outcome.added > 0 && <Button kind="ghost" onClick={() => void askBack()}>Take them back</Button>}
        <Button kind="primary" onClick={onClose}>Done</Button>
      </div>
    </div>}

    {stage.step === "ask" && <>
      <p class="transfer-lead">{`Take back ${count(stage.same, "item", "items")}?`}</p>
      <p class="transfer-text">{`This deletes ${stage.same === 1 ? "it" : "them"} from Vault, and Mini can't bring ${stage.same === 1 ? "it" : "them"} back. Make sure you still have the passwords in the file or in the other tool.`}{stage.changed ? ` ${stage.changed === 1 ? "1 item you changed since stays." : `${stage.changed} items you changed since stay.`}` : ""}</p>
      <div class="form-actions">
        <Button onClick={() => setStage({ step: "choose" })}>Keep them</Button>
        <Button kind="danger" onClick={() => void goBack()}>{`Delete ${count(stage.same, "item", "items")}`}</Button>
      </div>
    </>}

    {stage.step === "undoing" && <p class="transfer-lead">Taking back {Math.min(stage.done + 1, stage.of)} of {stage.of}…</p>}

    {stage.step === "undone" && <>
      <p class="transfer-lead">{stage.words}</p>
      {stage.stopped !== undefined && <p class="error" role="alert">{`It stopped early. ${refused(stage.stopped)}`}</p>}
      <div class="form-actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </>}
  </section>;
}

export function ExportCard({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const [result, setResult] = useState<{ ok: boolean; name: string; count: number } | null>(null);
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (result && focusFell()) card.current?.querySelector<HTMLElement>(".form-actions .btn")?.focus({ preventScroll: true });
  }, [result]);
  function exportNow() {
    const name = exportFileName();
    setResult({ ok: saveCsv(name, exportCsv(items)), name, count: items.length });
  }
  return <section ref={card} tabIndex={-1} class="create-card transfer-card" aria-labelledby="export-title" onKeyDown={e => { if (e.key === "Escape") onClose(); }}>
    <div class="card-head">
      <h2 id="export-title">Save a list without passwords</h2>
      <IconButton icon="x" label="Close" onClick={onClose} />
    </div>
    {result ? <>
      {result.ok
        ? <p class="transfer-text" role="status">Mini was asked to save {count(result.count, "item", "items")} as {result.name}. Look for it in your downloads; if no file appears, this window could not save it. The file is not encrypted: keep it private and delete it when you are done.</p>
        : <p class="error" role="alert">Could not save the file from this window.</p>}
      <div class="form-actions"><Button kind="primary" onClick={onClose}>Done</Button></div>
    </> : <>
      <Banner tone="warn" role="note" icon="warn" title="This file is not encrypted">Anyone who can open the file can read it. Keep it somewhere private and delete it when you are done.</Banner>
      <p class="transfer-text">The file lists the name, kind, site and username of your {count(items.length, "item", "items")}, as a CSV file a spreadsheet can open.</p>
      <p class="transfer-note">It is not a backup: passwords, keys, note text and 2FA setup keys are not in it. To back those up, open Settings › Privacy and security › Privacy and data and choose Make a backup.</p>
      <div class="form-actions">
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" onClick={exportNow}>Save unencrypted list</Button>
      </div>
    </>}
  </section>;
}
