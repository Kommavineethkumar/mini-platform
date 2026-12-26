// The import window: choose or drop what another tool exported, see what would be added, what is here already and what stays
// behind, then one button. With "Pictures in notes" on, the pictures of an export come along (keepPictures.ts). With nothing chosen it also offers the way back from the last import.
import { useGiven } from "@mini/bring/brought";
import { BringFiles, DROP_FILES_MAX, type BroughtFile } from "@mini/bring/drop";
import { refusalWords } from "@mini/bring/text";
import { BusyButton, Button, Checkbox, Dialog, Disclosure, ErrorNote, LinkButton, ProgressLine, ago } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, explain } from "../api";
import { useLabSwitch } from "../labSwitch";
import { canRedraw } from "../pictures/host";
import { addNotes, askHere, NotSeen, type Added } from "./desk";
import { PictureKeeper } from "./keepPictures";
import { TOOLS, count, notesWord, type LastImport } from "./model";
import { readMemory } from "./pictureMemory";
import { OFFER, addWords, behindWords, comeWords, knownWords, marksOf, overWords, picturesOf, planImport, prepare, stayWords, type AddedAs, type Prepared } from "./plan";
import { ACCEPT, ACCEPT_PICTURES, readNotes, type Reading } from "./read";
import "./bring.css";

const SAMPLE = 5, LEFT_SHOWN = 100;

export interface ImportNotesProps {
  /** The workspace the window was opened in: nothing is written to another one. */
  workspace: string | undefined;
  /** Files chosen already, in Mini's "Bring something in". */
  brought?: BroughtFile[];
  onAdded: (added: Added) => void;
  onTakeBack: (last: LastImport) => void;
  /** The files that were chosen hold highlights: they have a window of their own (highlights/). */
  onHighlights?: (files: BroughtFile[]) => void;
  onClose: () => void;
}

export default function ImportNotes({ workspace, brought, onAdded, onTakeBack, onHighlights, onClose }: ImportNotesProps) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [reading, setReading] = useState<Reading | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  /** Which of these notes are here already, and the notes that was asked for. */
  const [checked, setChecked] = useState<{ ready: Prepared; here: ReadonlySet<string>; was?: AddedAs } | null>(null);
  const [folderTags, setFolderTags] = useState(true);
  const [copies, setCopies] = useState(false);
  /** A dropped folder held more files than a drop gives. */
  const [cut, setCut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<LastImport | undefined>();
  const withPictures = useLabSwitch("labsPictures");
  /** How far the pictures are, while they are kept. */
  const [part, setPart] = useState<number | undefined>();
  const [stopping, setStopping] = useState(false);
  /** A stop before anything was added: the person's own wish, so it is said and is no error. */
  const [halted, setHalted] = useState<string | null>(null);
  const stop = useRef(false);
  const chosenFiles = useRef<{ files: BroughtFile[]; dropped: boolean } | null>(null);
  const asked = useRef(0);
  const folder = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null);
  // Closing the window ends what is being read.
  useEffect(() => () => { asked.current++; }, []);
  useEffect(() => { api.importCheck([], workspace).then((r) => setLast(r.last), () => undefined); }, [workspace]);

  const ready = useMemo(() => (reading ? prepare(reading, folderTags) : null), [reading, folderTags]);
  // What is here is asked again whenever the texts change, as a folder's tag is part of the text.
  useEffect(() => {
    if (!ready) return;
    let on = true;
    if (!ready.notes.length) { setChecked({ ready, here: new Set() }); return; }
    readMemory(workspace).then(async ({ addedAs: was }) => ({ ready, was, here: await askHere(marksOf(ready.notes, was), api, workspace) })).then((r) => { if (on) setChecked(r); }, (e) => { if (on) setError(explain(e)); });
    return () => { on = false; };
  }, [ready, workspace]);
  // The answer before stays on screen while a changed choice is looked up, so nothing jumps; its button waits.
  const plan = useMemo(() => (ready && checked ? planImport(checked.ready.notes, checked.here, copies, checked.was) : null), [ready, checked, copies]), stale = checked?.ready !== ready;

  const coming = useMemo(() => (plan && reading ? picturesOf(plan, reading) : null), [plan, reading]);

  const choose = async (files: BroughtFile[], dropped = false): Promise<void> => {
    if (!files.length || busy) return;
    if (onHighlights && await (await import("../highlights/read")).areHighlights(files)) { onHighlights(files); return; }
    chosenFiles.current = { files, dropped };
    const mine = ++asked.current, now = () => mine === asked.current;
    setChosen(files.length === 1 || !files[0]?.path.includes("/") ? files.map((f) => f.file.name) : [files[0].path.split("/")[0] ?? "Folder"]);
    setReading(null); setChecked(null); setError(null); setHalted(null); setCopies(false); setFolderTags(true); setCut(dropped && files.length >= DROP_FILES_MAX); setProgress("Reading the files…");
    try {
      const r = await readNotes(files, { pictures: withPictures, stopped: () => !now(), onProgress: (n) => { if (now()) setProgress(`Reading the files… ${notesWord(n)} so far`); } });
      await r.pictures?.found.settleKinds(canRedraw);
      if (now()) setReading(r);
    } catch (e) { if (now()) setError(refusalWords(e)); }
    if (now()) setProgress(null);
  };

  useGiven(brought, (files) => choose(files));
  // The switch was pressed in Settings while the window is open: the same files are read again with it.
  const readWith = useRef(withPictures);
  useEffect(() => {
    if (readWith.current === withPictures || busy) return;
    readWith.current = withPictures;
    if (chosenFiles.current) void choose(chosenFiles.current.files, chosenFiles.current.dropped);
  }, [withPictures, busy]);

  const run = async (): Promise<void> => {
    if (!plan || !reading || busy || stale) return;
    setBusy(true); setError(null); setHalted(null); setStopping(false); stop.current = false;
    let added = 0;
    const total = coming?.come ?? 0;
    const say = (): void => {
      setProgress(total && keeper ? `${keeper.turns.toLocaleString()} of ${count(total, "picture")} and ${added.toLocaleString()} of ${notesWord(plan.adds.length)} added so far` : `${notesWord(added)} added so far`);
      if (total && keeper) setPart((keeper.turns + added) / (total + plan.adds.length));
    };
    const keeper: PictureKeeper | undefined = reading.pictures && plan.adds.some((n) => n.shown !== undefined)
      ? new PictureKeeper(reading.pictures.found, workspace, { stopped: () => stop.current, onTurn: () => say() }) : undefined;
    if (total) say();
    /** Nothing was added, so the window stays: what is in the folder by now is said, and found there by the next try. */
    const nothing = (why?: string, seen = true): void => {
      const there = keeper?.there.size ?? 0;
      (why === undefined ? setHalted : setError)(`${why === undefined ? "Stopped. No notes were added." : seen ? `No notes were added. ${why}` : why}${there ? ` ${count(there, "picture")} ${there === 1 ? "is" : "are"} in your Pictures folder already, and ${there === 1 ? "is" : "are"} not kept twice when you try again.` : ""}`);
      setBusy(false); setProgress(null); setPart(undefined);
      // The button that was pressed is gone by now: the keyboard goes back to the one that tries again.
      requestAnimationFrame(() => { if (why === undefined || document.activeElement === document.body) box.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".btn.primary")?.focus(); });
    };
    try {
      const done = await addNotes(plan, reading.tool, copies, api, { workspace, keeper, onProgress: (n) => { added = n; say(); } });
      if (done.stopped && !done.added) { nothing(); return; }
      onAdded(done);
      onClose();
    } catch (e) {
      if (e instanceof NotSeen) nothing("Mini did not answer, so it is not known whether notes were added. Open this window again in a moment: it says what is here and can take it back.", false);
      else nothing(explain(e));
    }
  };

  const adds = plan?.adds.length ?? 0, waiting = progress !== null || (!!ready && !checked && !error);
  return (
    <Dialog title="Import notes" width={500} onClose={busy ? undefined : onClose}
      sub="Bring in what another app exported. You see what it would add before anything changes, and nothing leaves this device."
      footer={<>
        {busy && coming?.come ? <Button disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }}>{stopping ? "Stopping…" : "Stop"}</Button>
          : <Button disabled={busy} onClick={onClose}>{plan && !adds ? "Close" : "Cancel"}</Button>}
        {adds > 0 && <BusyButton kind="primary" busy={busy} disabled={stale} busyLabel="Adding…" onClick={() => void run()}>{`Add ${notesWord(adds)}${coming?.come ? ` and ${count(coming.come, "picture")}` : ""}`}</BusyButton>}
      </>}>
      <div class="bring" ref={box}>
        <BringFiles label="Files from another notes app" accept={withPictures ? `${ACCEPT},${ACCEPT_PICTURES}` : ACCEPT} multiple disabled={busy} fileNames={chosen} buttonLabel={chosen.length ? "Choose other files" : "Choose files"} onFiles={(f) => void choose(f, true)}
          hint={<>
            Obsidian, Notion, Evernote, Google Keep or Apple Notes: ZIP, Markdown, ENEX, text or web page files. Highlights from a Kindle or Readwise too. <LinkButton size="inline" disabled={busy} onClick={() => folder.current?.click()}>Choose a folder</LinkButton>
            <input ref={folder} type="file" hidden tabIndex={-1} aria-hidden="true" {...{ webkitdirectory: true }} data-notes-folder
              onChange={(e) => { const el = e.currentTarget, files = Array.from(el.files ?? [], (file) => ({ file, path: file.webkitRelativePath || file.name })); el.value = ""; void choose(files); }} />
          </>} />
        <ErrorNote error={error} />
        <p role="status" class={halted ? undefined : "sr-only"}>{halted}</p>
        {waiting && <div class="bring-wait"><ProgressLine label="Import" value={part} color="var(--sys-accent)" /><p class="muted">{progress ?? "Looking for notes that are already here…"}</p></div>}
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
            {!!coming?.come && <p>{comeWords(coming)}</p>}
            {[...(coming && reading.pictures && adds > 0 ? stayWords(coming, reading.pictures) : []), ...behindWords(reading.behind), ...(reading.offer && adds > 0 ? [OFFER] : [])].map((w) => <p key={w} class="muted">{w}</p>)}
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
