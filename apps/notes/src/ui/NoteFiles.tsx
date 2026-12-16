// A note out as a file, and `.md` files in as notes: what the editor's More menu calls (EditorMenus.tsx). The rules are
// portable.ts, the file handling noteFiles.ts. Export saves what is on screen, so it also works for a note that is not
// saved yet. Import always ends by saying what it did: a toast when every file became a note, else a list of the files
// it left out, each with the reason.
import { mini } from "@mini/sdk";
import { Button, Dialog } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { api, explain } from "../api";
import type { NoteView } from "../core";
import { PICK_ACCEPT, importFiles, importSummary, runImport, saveTextFile, type SendImport } from "../noteFiles";
import { exportNote, type ExportFormat, type ImportFile, type ImportReport } from "../portable";
import { MAX_NOTE_IMAGES, imageRefs, imageTallyWords, type StoredImage } from "../images";
import type { Announce, Ref } from "./types";

export interface NoteFiles {
  /** Save the open note's text as a file. */
  exportAs: (format: ExportFormat) => void;
  /** Open the file picker. Absent where importing does not apply (a shared space, or view only). */
  pick: (() => void) | undefined;
  /** The hidden picker and the import report; drawn once, by the app's root. */
  view: ComponentChildren;
}

type Outcome = { report: ImportReport; duplicates: ImportFile[]; workspace: string | undefined };

export function useNoteFiles({ current, draft, canImport, load, workspace, announce, readImage }: {
  current: NoteView | undefined; draft: string; canImport: boolean; load: () => Promise<void>; workspace: Ref<string | undefined>; announce: Announce;
  /** Reads one of the open note's own images for the file. Absent where notes keep none (a shared space): the file then says the image is not in it. */
  readImage?: (noteId: string, imageId: string) => Promise<Pick<StoredImage, "mime" | "data"> | null>;
}): NoteFiles {
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const exportAs = (format: ExportFormat) => {
    const now = Date.now();
    const text = draft, note = current;
    const save = (images: Map<string, Pick<StoredImage, "mime" | "data">>) => {
      const file = exportNote({ text, createdAt: note?.createdAt ?? now, updatedAt: note?.updatedAt ?? now }, format, (id) => images.get(id));
      // An image the file could not carry is said with the save, in the same breath: the file itself says it too.
      const left = imageTallyWords(file.images);
      // The frame's downloads take it from here: Notes cannot see where it lands, so it says "Saving", not "Saved".
      if (saveTextFile(file)) void mini.ui.toast(left ? `Saving as ${file.fileName}. ${left}` : `Saving as ${file.fileName}`);
      else mini.ui.toastError("Could not save a file here. Use Copy as Markdown instead.");
    };
    // The note's own images are read first and written into the file (images.ts). A note with none saves at once.
    const ids = imageRefs(text).slice(0, MAX_NOTE_IMAGES);
    if (!ids.length || !note || !readImage) { save(new Map()); return; }
    void (async () => {
      const images = new Map<string, Pick<StoredImage, "mime" | "data">>();
      for (const id of ids) { const image = await readImage(note.id, id).catch(() => null); if (image) images.set(id, image); }
      save(images);
    })();
  };

  /** One import from start to report. Only one runs at a time. */
  const run = async (ws: string | undefined, work: (send: SendImport) => Promise<{ report: ImportReport; duplicates: ImportFile[] }>) => {
    if (busy.current) return;
    busy.current = true; setWorking(true);
    announce("Importing files…");
    try {
      const out = await work((files, duplicates) => api.importFiles(files, duplicates, ws));
      if (out.report.imported.length) await load();
      const { title } = importSummary(out.report);
      announce(title);
      if (out.report.skipped.length) setOutcome({ ...out, workspace: ws });
      else { setOutcome(null); void mini.ui.toast(title); }
    } catch (e) {
      // Reading or reporting itself failed: nothing is known to be saved, and that is said.
      setOutcome(null);
      mini.ui.toastError(`Import did not finish: ${explain(e)}`);
    } finally { busy.current = false; setWorking(false); }
  };

  const onPicked = (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    const picked = Array.from(el.files ?? []);
    // Cleared at once, so picking the same file again is a new pick.
    el.value = "";
    if (!picked.length || !canImport) return;
    const ws = workspace.current;
    void run(ws, (send) => runImport(picked, send, { explain }));
  };

  const copies = outcome?.duplicates ?? [];
  const summary = outcome ? importSummary(outcome.report) : null;
  const close = () => setOutcome(null);
  const view = (
    <>
      <input ref={input} type="file" multiple accept={PICK_ACCEPT} hidden tabIndex={-1} aria-hidden="true" data-notes-import onChange={onPicked} />
      {outcome && summary && (
        <Dialog title={summary.title} sub={summary.sub} width={440} onClose={close}
          footer={<>
            {copies.length > 0 && (
              <Button disabled={working} onClick={() => void run(outcome.workspace, (send) => importFiles(copies, send, { duplicates: "keep", explain }))}>
                {copies.length === 1 ? "Import 1 as a copy" : `Import ${copies.length} as copies`}
              </Button>
            )}
            <Button kind="primary" onClick={close}>Done</Button>
          </>}>
          <ul class="import-skipped" aria-label="Files that were skipped">
            {outcome.report.skipped.map((s, i) => (
              <li key={`${i}:${s.file}`}><span class="import-file">{s.file}</span><span class="muted">{s.reason}</span></li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
  return { exportAs, pick: canImport ? () => input.current?.click() : undefined, view };
}
