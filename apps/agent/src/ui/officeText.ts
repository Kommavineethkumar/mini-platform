// PDF, Office and text files in the composer: which of the dropped or picked things they are, and what is said about the rest. Reading the words
// out of one is `@mini/filetext/office`, which Mini's menu bar uses too, or `pdfWords.ts`.
import { isOfficeName } from "@mini/filetext/office";
import { MAX_ATTACHMENTS } from "../core/launch";

export * from "@mini/filetext/office";
/** Text files the reader takes too. Told by name here and by their bytes once read, so a table that is no table is refused in words. */
const TEXT_NAMES = ["txt", "md", "csv", "tsv", "json", "log"];
export const OFFICE_ACCEPT = [".pdf,.docx,.xlsx,.pptx", ...TEXT_NAMES.map((x) => `.${x}`)].join(",");

/** Words for the composer when Office files are picked or dropped. */
export const OFFICE_ATTACH = {
  tooMany: `A message can carry up to ${MAX_ATTACHMENTS} files.`,
  refused: "Only pictures and PDF, Word, Excel, PowerPoint or text files can be attached.",
  /** Linux windows get a copied file's place and not the file. */
  notHanded: "A copied file can't be pasted here on this computer. Press Add, then Attach files, or drag it onto the message box.",
} as const;

export const isPdfFile = (f: { name?: string; type?: string }): boolean => /\.pdf$/i.test(f.name ?? "") || f.type === "application/pdf";
/** A text file by its name: notes, tables (CSV), data and logs. */
export const isTextFile = (f: { name?: string }): boolean => TEXT_NAMES.includes(/\.([a-z]+)$/i.exec(f.name ?? "")?.[1]?.toLowerCase() ?? "");
const readable = (f: File) => isOfficeName(f.name ?? "") || isPdfFile(f) || isTextFile(f);

/** The PDF, Office and text files among picked or dropped things, by name (MIME types vary between browsers). Pictures and other files are left alone. */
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
