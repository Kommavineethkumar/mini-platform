// A file named in an answer or in a command's output, as a quiet link that opens it in the Editor. It only marks the place:
// the press is heard by one listener on the document (openPlace.ts), so drawing it while an answer streams costs nothing.
import type { ComponentChildren } from "preact";
import { fileRefOf, refText, splitFileRefs, type FileRef } from "./fileRefs";
import { fileLinksOn, isTable } from "./openPlace";

const tipOf = (r: FileRef, path: string) => !r.line && isTable(path) ? `Open ${path}` : `Open ${path} in the Editor${r.line ? ` at line ${r.line}` : ""}`;

/** `named`: the path as it may be shown, where numbers are masked. The whole place in `data-file`, read again on the press. A span, not a button: its words are selected and copied with the rest. */
export function FileRefLink({ at, named, children }: { at: FileRef; named?: string; children?: ComponentChildren }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an anchor needs an address, and this opens a file through the shell
    <span class="ag-file-link" role="link" tabIndex={0} title={tipOf(at, named ?? at.path)} data-file={`${refText(at)}${at.line && at.column ? `:${at.column}` : ""}`}>{children ?? refText(at)}</span>
  );
}

/** What stood in code marks, as a link when all of it is one file; undefined for the usual. */
export function codeFileLink(text: string): ComponentChildren | undefined {
  const at = fileLinksOn() ? fileRefOf(text) : undefined;
  return at && <FileRefLink at={at}>{text}</FileRefLink>;
}

/** Ordinary words with the files and lines in them as links; undefined when there are none. */
export function textFileLinks(text: string): ComponentChildren | undefined {
  const pieces = fileLinksOn() ? splitFileRefs(text) : undefined;
  return pieces?.map((p, i) => (typeof p === "string" ? p : <FileRefLink key={i} at={p.ref}>{p.text}</FileRefLink>));
}

/** The words of a Markdown link whose address is a file here (`[the loop](src/loop.ts#L40)`); undefined when it is not one. */
export function addressFileLink(href: string, shown: ComponentChildren): ComponentChildren | undefined {
  const at = fileLinksOn() ? fileRefOf(href) : undefined;
  return at && <FileRefLink at={at}>{shown}</FileRefLink>;
}
