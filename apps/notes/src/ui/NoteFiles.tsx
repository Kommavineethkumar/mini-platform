// The note as a file, all notes as files, and notes from other tools: what the editor's More menu calls (EditorMenus.tsx). The
// rules for one note are portable.ts; bringing in and taking all out are bring/, loaded when they are first asked for. Export
// saves what is on screen, so it also works for a note that is not saved yet.
import { useBrought } from "@mini/bring/brought";
import type { BroughtFile } from "@mini/bring/drop";
import { saveFile, saveZip } from "@mini/bring/save";
import { mini } from "@mini/sdk";
import { onBroughtFiles } from "@mini/sdk/broughtFile";
import type { ComponentChildren, ComponentType } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { api, explain } from "../api";
import type { ImportNotesProps } from "../bring/ImportNotes";
import { titleOf, type NoteView } from "../core";
import { saveTextFile } from "../noteFiles";
import { withoutPaths, type Turned } from "../leave/turn";
import { useLeave } from "../leave/useLeave";
import { picturesForPage } from "../pictures/host";
import { forFile } from "../present/model";
import { diagramPictures } from "../rich/raster";
import { plainRich } from "../rich/plain";
import { usePrint } from "../print/usePrint";
import { exportNote, type ExportFormat, type WrittenAs } from "../portable";
import { stayWords } from "../stays";
import type { Announce, Ref } from "./types";

export interface NoteFiles {
  /** The note as it leaves for a place that cannot follow a line to another note: the parts it shows are written out (liveparts/). */
  written: () => string;
  /** Save the open note's text as a file. */
  exportAs: (format: ExportFormat) => void;
  /** Save the open note as a Word document. */
  exportWord: () => void;
  /** Ask how the note's sources are written before it is copied (leave/): true when it has any, and the copy is made there. */
  copyOut: (way: "copyFormatted" | "copyMarkdown") => boolean;
  /** Save the open note as a PowerPoint file: each heading a slide. */
  exportSlides: () => void;
  /** Print the open note, or save it as a PDF (labs): absent while the switch is off, or with no note open. */
  print: (() => void) | undefined;
  /** Save every note as one ZIP of Markdown files. */
  exportAll: () => void;
  /** Open the import window. Absent where importing does not apply (a shared space, or view only). */
  pick: (() => void) | undefined;
  /** The import window, and the one a note with sources leaves by; drawn once, by the app's root. */
  view: ComponentChildren;
}

/** The button on the toast after an import. The shell sends its words back as `command toast.action`. */
export const TAKE_BACK = "Take them back";

export function useNoteFiles({ current, draft, open: noteOpen, canImport, shared, load, workspace, announce, written: writtenOut }: {
  current: NoteView | undefined; draft: string; /** A note is in the editor. */ open: boolean; canImport: boolean;
  /** The notes on screen where a team keeps them and not this device: they are what "all notes" means there. */
  shared: readonly NoteView[] | undefined;
  load: () => Promise<void>; workspace: Ref<string | undefined>; announce: Announce;
  /** `text` with the parts of other notes it shows written out. Absent while there are none to show. */
  written?: ((text: string) => { text: string }) | undefined;
}): NoteFiles {
  const [open, setOpen] = useState<{ Window: ComponentType<ImportNotesProps>; workspace: string | undefined; brought?: BroughtFile[] } | null>(null);
  /** Stops waiting for the toast's button. */
  const settled = useRef<(() => void) | undefined>();
  const busy = useRef(false);

  const written = () => (draft.includes("![[") ? writtenOut?.(draft).text ?? draft : draft);
  const pagePictures = async () => { const text = written(); return text.includes("![") ? picturesForPage(text) : undefined; };
  const save = (format: ExportFormat, said?: string, pictures?: ReadonlyMap<string, string>, as?: WrittenAs) => {
    const now = Date.now();
    const file = exportNote({ text: format === "html" ? written() : draft, createdAt: current?.createdAt ?? now, updatedAt: current?.updatedAt ?? now, look: current?.look }, format, pictures, as);
    // The frame's downloads take it from here: Notes cannot see where it lands, so it says "Saving", not "Saved".
    const stays = format === "markdown" ? stayWords([{ text: draft, look: current?.look }]) : "";
    if (saveTextFile(file)) void mini.ui.toast(said ?? [`Saving as ${file.fileName}`, stays].filter(Boolean).join(". "));
    else mini.ui.toastError("Could not save a file here. Use Copy as Markdown instead.");
  };

  const exportAs = async (format: ExportFormat, said?: string) => save(format, said, format === "html" ? await pagePictures() : undefined);
  const saveWord = (t?: Turned) => {
    const title = titleOf(draft);
    void Promise.all([import("../leave/word"), import("../leave/turn"), diagramPictures(written())]).then(([w, { turnSources }, pictures]) => {
      const name = w.wordName(title);
      return saveFile(name, w.wordFile(title, t ?? turnSources(written(), { as: "asIs", style: "apa" }), pictures), w.WORD_TYPE) ? name : null;
    }).catch(() => null).then((name) => { if (name) void mini.ui.toast(`Saving as ${name}`); else mini.ui.toastError("Could not save the document here. Try again."); });
  };
  const leave = useLeave({ draft, written, noteKey: noteOpen ? current?.id ?? "new" : "", pictures: pagePictures, saveAs: (format, as, said) => save(format, said, undefined, as), saveWord });
  const print = usePrint({ draft: written(), open: noteOpen, pictures: pagePictures, sources: () => leave.ask("print"), saveInstead: (said) => void exportAs("html", said) });

  const exportSlides = () => {
    void import("@mini/deck/save").then((m) => { const file = forFile(withoutPaths(written())); return m.saveSlides({ title: titleOf(draft), words: plainRich(file.text), notes: file.notes, team: mini.team ?? null }); }).catch(() => null)
      .then((name) => { if (name) void mini.ui.toast(`Saving as ${name}`); else mini.ui.toastError("Could not save the slides here. Try again."); });
  };

  const exportAll = async () => {
    if (busy.current) return;
    busy.current = true;
    announce("Collecting your notes…");
    try {
      const [{ allNotes }, { notesWord }] = await Promise.all([import("../bring/desk"), import("../bring/model")]);
      const zip = await allNotes(api, shared);
      if (!zip) mini.ui.toast("There are no notes to export");
      else if (saveZip(zip.name, zip.bytes)) mini.ui.toast([`Saving ${notesWord(zip.count)} as ${zip.name}`, zip.stays].filter(Boolean).join(". "));
      else mini.ui.toastError("Could not save a file here. Try again.");
    } catch (e) { mini.ui.toastError(`Your notes were not exported. ${explain(e)}`); } finally { busy.current = false; }
  };

  const takeBack = async (id: string, ws: string | undefined) => {
    if (busy.current) return;
    busy.current = true;
    settled.current?.();
    announce("Taking the notes back…");
    try {
      const [done, { picturesStay }] = await Promise.all([api.importUndo(id, ws), import("../bring/pictureMemory")]);
      const message = `${done.message}${await picturesStay(id, ws)}`;
      await load();
      mini.ui.toast(message);
      announce(message);
    } catch (e) { mini.ui.toastError(explain(e)); } finally { busy.current = false; }
  };
  const act = useRef(takeBack);
  act.current = takeBack;
  /** From an import on, its toast's button may be pressed. Only the last one can be taken back. */
  const listen = (id: string, ws: string | undefined) => {
    settled.current?.();
    const off = mini.on("command", ({ name, args }) => {
      if (name === "toast.action" && (args as { action?: unknown } | undefined)?.action === TAKE_BACK) void act.current(id, ws);
    });
    settled.current = () => { off(); settled.current = undefined; };
  };
  useEffect(() => () => settled.current?.(), []);

  const pick = async (brought?: BroughtFile[]) => {
    const ws = workspace.current;
    try {
      const marked = !!brought && await (await import("../highlights/read")).areHighlights(brought);
      const m = marked ? await import("../highlights/ImportHighlights") : await import("../bring/ImportNotes");
      setOpen({ Window: m.default, workspace: ws, ...(brought ? { brought } : {}) });
    } catch { mini.ui.toastError("The import window did not open. Try again."); }
  };
  useBrought((take) => onBroughtFiles(mini, take), (files) => {
    if (!canImport) return "Notes can’t import into this shared space. Open your own notes first, then try again.";
    void pick(files);
  });
  const onAdded: ImportNotesProps["onAdded"] = (r) => {
    void import("../bring/desk").then(({ addedWords, restWords }) => {
      const said = r.said ?? (r.added ? addedWords(r.added, r.from, r.pictures?.there) : "These notes were already here"), rest = restWords(r);
      // What it added can be taken back also when it stopped half way.
      if (r.added) listen(r.import, open?.workspace);
      mini.ui.toast(r.error === undefined ? (rest ? `${said}. ${rest}` : said) : `${said}. The rest were not: ${explain(r.error)}`, r.added ? TAKE_BACK : undefined);
      announce(said);
      return load();
    });
  };

  const view = <>{leave.view}{open && canImport && <open.Window workspace={open.workspace} brought={open.brought} onAdded={onAdded} onTakeBack={(l) => void takeBack(l.id, open.workspace)} onHighlights={(files) => void pick(files)} onClose={() => setOpen(null)} />}</>;
  return { written, exportAs: (format) => { if (!leave.ask(format)) void exportAs(format); }, exportWord: () => { if (!leave.ask("word")) saveWord(); }, copyOut: leave.ask, exportSlides, exportAll: () => void exportAll(), print, pick: canImport ? () => void pick() : undefined, view };
}
