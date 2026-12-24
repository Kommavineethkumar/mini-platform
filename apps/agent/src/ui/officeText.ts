// PDF and Office files in the composer: which of the dropped or picked things they are, and what is said about the rest. Reading the words
// out of one is `@mini/filetext/office`, which Mini's menu bar uses too, or `pdfWords.ts`.
import { isOfficeName } from "@mini/filetext/office";
import { MAX_ATTACHMENTS } from "../core/launch";

export * from "@mini/filetext/office";
export const OFFICE_ACCEPT = ".pdf,.docx,.xlsx,.pptx";

/** Words for the composer when Office files are picked or dropped. */
export const OFFICE_ATTACH = {
  tooMany: `A message can carry up to ${MAX_ATTACHMENTS} files.`,
  refused: "Only pictures and PDF, Word, Excel or PowerPoint files can be attached.",
} as const;

export const isPdfFile = (f: { name?: string; type?: string }): boolean => /\.pdf$/i.test(f.name ?? "") || f.type === "application/pdf";
const readable = (f: File) => isOfficeName(f.name ?? "") || isPdfFile(f);

/** The PDF and Office files among picked or dropped things, by name (MIME types vary between browsers). Pictures and other files are left alone. */
export function documentFiles(src: { files?: ArrayLike<File> | null; items?: ArrayLike<DataTransferItem> | null } | null | undefined): File[] {
  if (!src) return [];
  const out: File[] = [];
  for (const f of Array.from(src.files ?? [])) if (f && readable(f)) out.push(f);
  if (!out.length) {
    for (const it of Array.from(src.items ?? [])) {
      if (it?.kind !== "file") continue;
      const f = it.getAsFile();
      if (f && readable(f)) out.push(f);
    }
  }
  return out;
}

/** A PDF that came as base64 with a hand-off (`Launch.pdfs`), as the file it was. */
export const pdfFile = (x: { name: string; data: string }): File => new File([Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0))], /\.pdf$/i.test(x.name) ? x.name : `${x.name}.pdf`, { type: "application/pdf" });
