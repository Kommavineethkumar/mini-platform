// The view's side of export and import (portable.ts holds the rules). A file is saved the way Mini's other apps save
// one: through this frame's own downloads, on the person's press (the app frame allows downloads; Agent's "Export trace"
// and the Browser's reports do the same). Files come in through a file picker the person opens. Nothing is read from
// or written to the disk any other way, and nothing is sent anywhere.
import { MAX_TEXT } from "./core";
import { SKIP_REASON, type ExportedFile, type ImportFile, type ImportReport, type SkipCode, type SkippedFile } from "./portable";

/** Hand the person a file to save. False when this frame cannot. */
export function saveTextFile(file: ExportedFile): boolean {
  let url = "";
  let a: HTMLAnchorElement | null = null;
  try {
    url = URL.createObjectURL(new Blob([file.text], { type: file.mime }));
    a = document.createElement("a");
    a.href = url;
    a.download = file.fileName;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    // The download reads the blob as it starts, well within this.
    const done = url;
    setTimeout(() => URL.revokeObjectURL(done), 60_000);
    return true;
  } catch {
    a?.remove();
    if (url) { try { URL.revokeObjectURL(url); } catch { /* nothing to release */ } }
    return false;
  }
}

/** What the file picker offers. The names are checked again when the files are read: a picker's filter is only a hint. */
export const PICK_ACCEPT = ".md,.markdown,text/markdown";
/** A picked file: the parts of a `File` an import reads. */
export type PickedFile = Pick<File, "name" | "size" | "arrayBuffer">;

/**
 * A file larger than this cannot be a note: a note holds `MAX_TEXT` characters, a character takes at most three bytes as
 * UTF-8 for each unit counted, and the header an export writes is small. Such a file is reported without being read, so
 * picking a 50 MB file costs nothing.
 */
export const MAX_FILE_BYTES = MAX_TEXT * 3 + 8_192;
/** Files in one call to the worker, and the characters they hold together: a call stays a few megabytes at most. */
const CALL_FILES = 20;
const CALL_CHARS = 1_000_000;

const NOT_UTF8 = "Not UTF-8 text. Save it as UTF-8 and import it again";
const skip = (file: string, code: Exclude<SkipCode, "duplicate">, reason = SKIP_REASON[code]): SkippedFile => ({ file, code, reason });

/** The picked files as text for the worker, and the ones that are plainly not notes, each with why. */
export async function readPicked(picked: readonly PickedFile[]): Promise<{ files: ImportFile[]; skipped: SkippedFile[] }> {
  const files: ImportFile[] = [];
  const skipped: SkippedFile[] = [];
  for (const f of picked) {
    const name = f.name || "Unnamed file";
    if (!/\.(md|markdown)$/i.test(name)) { skipped.push(skip(name, "not_markdown")); continue; }
    if (f.size > MAX_FILE_BYTES) { skipped.push(skip(name, "too_long")); continue; }
    if (f.size === 0) { skipped.push(skip(name, "empty")); continue; }
    let bytes: ArrayBuffer;
    try { bytes = await f.arrayBuffer(); } catch { skipped.push(skip(name, "unreadable")); continue; }
    try {
      // Strict: a file in another encoding is named, not imported with its letters replaced.
      files.push({ name, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) });
    } catch { skipped.push(skip(name, "not_text", NOT_UTF8)); }
  }
  return { files, skipped };
}

/** Sends one batch of files to `notes.import.v1`. */
export type SendImport = (files: ImportFile[], duplicates?: "keep") => Promise<ImportReport>;

function batches(files: ImportFile[]): ImportFile[][] {
  const out: ImportFile[][] = [];
  let cur: ImportFile[] = [];
  let chars = 0;
  for (const f of files) {
    if (cur.length && (cur.length >= CALL_FILES || chars + f.text.length > CALL_CHARS)) { out.push(cur); cur = []; chars = 0; }
    cur.push(f);
    chars += f.text.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Import already-read files: in as many calls as their size asks for, with every answer joined into one report. If a
 * call fails, the files it held and every later file are reported as not saved with what went wrong, and what earlier
 * calls saved stays in the report: the person always sees where every file ended. `duplicates` are the files the worker
 * skipped because their text is already a note, with their text, for "import as copies".
 */
export async function importFiles(files: ImportFile[], send: SendImport, opts: { duplicates?: "keep"; explain?: (e: unknown) => string } = {}): Promise<{ report: ImportReport; duplicates: ImportFile[] }> {
  const report: ImportReport = { imported: [], skipped: [] };
  const duplicates: ImportFile[] = [];
  let failed: string | null = null;
  for (const batch of batches(files)) {
    if (failed === null) {
      try {
        const r = await send(batch, ...(opts.duplicates ? [opts.duplicates] as const : []));
        report.imported.push(...r.imported);
        report.skipped.push(...r.skipped);
        // The report names files, so two picked files of one name can only be told apart when they ended the same way:
        // a copy is offered for a name only when every file of that name in the call was skipped as already here.
        const already = new Map<string, number>();
        for (const s of r.skipped) if (s.code === "duplicate") already.set(s.file, (already.get(s.file) ?? 0) + 1);
        for (const f of batch) if (already.get(f.name) === batch.filter((x) => x.name === f.name).length) duplicates.push(f);
        continue;
      } catch (e) {
        failed = (opts.explain ?? ((x: unknown) => String((x as Error)?.message ?? x)))(e);
      }
    }
    for (const f of batch) report.skipped.push(skip(f.name, "not_saved", `Not saved: ${failed}`));
  }
  return { report, duplicates };
}

/** Read picked files and import them (`readPicked`, then `importFiles`), as one report in the order things happened. */
export async function runImport(picked: readonly PickedFile[], send: SendImport, opts: { duplicates?: "keep"; explain?: (e: unknown) => string } = {}): Promise<{ report: ImportReport; duplicates: ImportFile[] }> {
  const read = await readPicked(picked);
  const out = await importFiles(read.files, send, opts);
  return { report: { imported: out.report.imported, skipped: [...read.skipped, ...out.report.skipped] }, duplicates: out.duplicates };
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** An import in a line or two: how many notes it made, and how many files it left out. */
export function importSummary(report: ImportReport): { title: string; sub: string | undefined } {
  const made = report.imported.length;
  const left = report.skipped.length;
  return {
    title: made ? `Imported ${count(made, "note", "notes")}` : "No notes were imported",
    sub: left ? `${count(left, "file was", "files were")} skipped` : undefined,
  };
}
