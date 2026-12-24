// Office files in the composer: which of the dropped or picked things they are, and what is said about the rest. Reading the words out of
// one is `@mini/filetext/office`, which Mini's menu bar uses too.
import { isOfficeName } from "@mini/filetext/office";
import { MAX_ATTACHMENTS } from "../core/launch";

export * from "@mini/filetext/office";
export const OFFICE_ACCEPT = ".docx,.xlsx,.pptx";

/** Words for the composer when Office files are picked or dropped. */
export const OFFICE_ATTACH = {
  tooMany: `A message can carry up to ${MAX_ATTACHMENTS} files.`,
  refused: "Only pictures and Word, Excel or PowerPoint files can be attached.",
  /** A dropped PDF is not read (the Reader has it by path only); the chip reads the one the Reader has open. */
  pdfDropped: "A dropped PDF can't be read yet. Open it in the Reader, then choose Add, Add context, PDF in Reader.",
} as const;

/** The Office files among picked or dropped things, by name (MIME types vary between browsers). Pictures and other files are left alone. */
export function officeFiles(src: { files?: ArrayLike<File> | null; items?: ArrayLike<DataTransferItem> | null } | null | undefined): File[] {
  if (!src) return [];
  const out: File[] = [];
  for (const f of Array.from(src.files ?? [])) if (f && isOfficeName(f.name ?? "")) out.push(f);
  if (!out.length) {
    for (const it of Array.from(src.items ?? [])) {
      if (it?.kind !== "file") continue;
      const f = it.getAsFile();
      if (f && isOfficeName(f.name ?? "")) out.push(f);
    }
  }
  return out;
}

/** Whether a PDF is among the dropped things, by name or type (it is told apart from other refused files only to say where PDFs can be read). */
export function droppedPdf(src: { files?: ArrayLike<File> | null; items?: ArrayLike<DataTransferItem> | null } | null | undefined): boolean {
  if (!src) return false;
  const isPdf = (f: { name?: string; type?: string } | null | undefined) => !!f && (/\.pdf$/i.test(f.name ?? "") || f.type === "application/pdf");
  if (Array.from(src.files ?? []).some(isPdf)) return true;
  return Array.from(src.items ?? []).some((it) => it?.kind === "file" && (it.type === "application/pdf" || isPdf(it.getAsFile())));
}
