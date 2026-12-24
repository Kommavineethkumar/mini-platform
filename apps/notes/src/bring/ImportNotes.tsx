// The import window: choose or drop what another tool exported, see what would be added, what is here already and what stays
// behind, then one button. With nothing chosen it also offers the way back from the last import.
import { useGiven } from "@mini/bring/brought";
import { BringFiles, DROP_FILES_MAX, type BroughtFile } from "@mini/bring/drop";
import { refusalWords } from "@mini/bring/text";
import { BusyButton, Button, Checkbox, Dialog, Disclosure, ErrorNote, LinkButton, ProgressLine, ago } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, explain } from "../api";
import { addNotes, type Added } from "./desk";
import { TOOLS, notesWord, type LastImport } from "./model";
import { addWords, behindWords, knownWords, marksOf, overWords, planImport, prepare, type Prepared } from "./plan";
import { ACCEPT, readNotes, type Reading } from "./read";
import "./bring.css";

const SAMPLE = 5, LEFT_SHOWN = 100;

export interface ImportNotesProps {
  /** The workspace the window was opened in: nothing is written to another one. */
  workspace: string | undefined;
  /** Files that were chosen already, on Mini's page "Bring your things". */
  brought?: BroughtFile[];
  onAdded: (added: Added) => void;
  onTakeBack: (last: LastImport) => void;
  onClose: () => void;
}

export default function ImportNotes({ workspace, brought, onAdded, onTakeBack, onClose }: ImportNotesProps) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [reading, setReading] = useState<Reading | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  /** Which of these notes are here already, and the notes that was asked for. */
  const [checked, setChecked] = useState<{ ready: Prepared; here: ReadonlySet<string> } | null>(null);
  const [folderTags, setFolderTags] = useState(true);
  const [copies, setCopies] = useState(false);
  /** A dropped folder held more files than a drop gives. */
  const [cut, setCut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<LastImport | undefined>();
  const asked = useRef(0);
  const folder = useRef<HTMLInputElement>(null);
  // Closing the window ends what is being read.
  useEffect(() => () => { asked.current++; }, []);
  useEffect(() => { api.importCheck([], workspace).then((r) => setLast(r.last), () => undefined); }, [workspace]);

  const ready = useMemo(() => (reading ? prepare(reading, folderTags) : null), [reading, folderTags]);
  // What is here is asked again whenever the texts change, as a folder's tag is part of the text.
  useEffect(() => {
    if (!ready) return;
    let on = true;
    if (!ready.notes.length) { setChecked({ ready, here: new Set() }); return; }
    api.importCheck(marksOf(ready.notes), workspace).then((r) => { if (on) setChecked({ ready, here: new Set(r.here) }); }, (e) => { if (on) setError(explain(e)); });
    return () => { on = false; };
  }, [ready, workspace]);
  // The answer before stays on screen while a changed choice is looked up, so nothing jumps; its button waits.
  const plan = ready && checked ? planImport(checked.ready.notes, checked.here, copies) : null, stale = checked?.ready !== ready;

  const choose = async (files: BroughtFile[], dropped = false): Promise<void> => {
    if (!files.length || busy) return;
    const mine = ++asked.current, now = () => mine === asked.current;
    setChosen(files.length === 1 || !files[0]?.path.includes("/") ? files.map((f) => f.file.name) : [files[0].path.split("/")[0] ?? "Folder"]);
    setReading(null); setChecked(null); setError(null); setCopies(false); setFolderTags(true); setCut(dropped && files.length >= DROP_FILES_MAX); setProgress("Reading the files…");
    try {
      const r = await readNotes(files, { stopped: () => !now(), onProgress: (n) => { if (now()) setProgress(`Reading the files… ${notesWord(n)} so far`); } });
      if (now()) setReading(r);
    } catch (e) { if (now()) setError(refusalWords(e)); }
    if (now()) setProgress(null);
  };

  useGiven(brought, (files) => choose(files));

  const run = async (): Promise<void> => {
    if (!plan || !reading || busy || stale) return;
    setBusy(true); setError(null);
    try {
      const done = await addNotes(plan, reading.tool, copies, api, { workspace, onProgress: (n) => setProgress(`${notesWord(n)} added so far`) });
      onAdded(done);
      onClose();
    } catch (e) { setError(`No notes were added. ${explain(e)}`); setBusy(false); setProgress(null); }
  };

  const adds = plan?.adds.length ?? 0, waiting = progress !== null || (!!ready && !checked && !error);
  return (
    <Dialog title="Import notes" width={500} onClose={busy ? undefined : onClose}
      sub="Bring in what another app exported. You see what it would add before anything changes, and nothing leaves this device."
      footer={<>
        <Button disabled={busy} onClick={onClose}>{plan && !adds ? "Close" : "Cancel"}</Button>
        {adds > 0 && <BusyButton kind="primary" busy={busy} disabled={stale} busyLabel="Adding…" onClick={() => void run()}>{`Add ${notesWord(adds)}`}</BusyButton>}
      </>}>
      <div class="bring">
        <BringFiles label="Files from another notes app" accept={ACCEPT} multiple disabled={busy} fileNames={chosen} buttonLabel={chosen.length ? "Choose other files" : "Choose files"} onFiles={(f) => void choose(f, true)}
          hint={<>
            Obsidian, Notion, Evernote, Google Keep or Apple Notes: ZIP, Markdown, ENEX, text or web page files. <LinkButton size="inline" disabled={busy} onClick={() => folder.current?.click()}>Choose a folder</LinkButton>
            <input ref={folder} type="file" hidden tabIndex={-1} aria-hidden="true" {...{ webkitdirectory: true }} data-notes-folder
              onChange={(e) => { const el = e.currentTarget, files = Array.from(el.files ?? [], (file) => ({ file, path: file.webkitRelativePath || file.name })); el.value = ""; void choose(files); }} />
          </>} />
        <ErrorNote error={error} />
        {waiting && <div class="bring-wait"><ProgressLine label="Import" color="var(--sys-accent)" /><p class="muted">{progress ?? "Looking for notes that are already here…"}</p></div>}
        <div role="status" class="bring-found">
          {plan && ready && reading && <>
            <p><b>{addWords(plan, reading.tool)}</b></p>
            {adds > 0 && (
              <ul class="bring-sample" aria-label="The first notes">
                {plan.adds.slice(0, SAMPLE).map((n) => <li key={n.mark}>{n.title}</li>)}
                {adds > SAMPLE && <li class="muted">{`and ${(adds - SAMPLE).toLocaleString()} more`}</li>}
              </ul>
            )}
            {plan.known > 0 && adds > 0 && !copies && <p>{knownWords(plan.known)}</p>}
            {plan.over > 0 && <p>{overWords(plan.over)}</p>}
            {cut && <p>{`Only the first ${DROP_FILES_MAX.toLocaleString()} files of the folder were read. Use “Choose a folder” or a ZIP file for all of them.`}</p>}
            {behindWords(reading.behind).map((w) => <p key={w} class="muted">{w}</p>)}
          </>}
        </div>
        {plan && ready && ((ready.folders?.example && adds > 0) || plan.known > 0) && (
          <div class="bring-choices">
            {ready.folders?.example && adds > 0 && <Checkbox checked={folderTags} disabled={busy} onChange={setFolderTags} label="Add each note's folder as a tag"
              sub={`Notes has no folders. A tag like #${ready.folders.example} keeps them together.${ready.folders.without ? ` ${ready.folders.without} ${ready.folders.without === 1 ? "folder has a name" : "folders have names"} a tag can't hold.` : ""}`} />}
            {plan.known > 0 && <Checkbox checked={copies} disabled={busy} onChange={setCopies} label={plan.known === 1 ? "Also add the one that is already here, as a copy" : `Also add the ${plan.known.toLocaleString()} that are already here, as copies`} />}
          </div>
        )}
        {plan && ready && ready.left.length > 0 && (
          <Disclosure title={ready.left.length === 1 ? "1 is left out" : `${ready.left.length.toLocaleString()} are left out`}>
            <ul class="import-skipped" aria-label="What is left out">
              {ready.left.slice(0, LEFT_SHOWN).map((l, i) => <li key={`${i}:${l.name}`}><span class="import-file">{l.name}</span><span class="muted">{l.reason}</span></li>)}
              {ready.left.length > LEFT_SHOWN && <li class="muted">{`and ${(ready.left.length - LEFT_SHOWN).toLocaleString()} more`}</li>}
            </ul>
          </Disclosure>
        )}
        {!chosen.length && last && (
          <p class="muted">{`Last import: ${notesWord(last.count)} from ${TOOLS[last.from]}, ${ago(last.at).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}. `}<LinkButton size="inline" onClick={() => { onClose(); onTakeBack(last); }}>{last.count === 1 ? "Take it back" : "Take them back"}</LinkButton></p>
        )}
      </div>
    </Dialog>
  );
}
