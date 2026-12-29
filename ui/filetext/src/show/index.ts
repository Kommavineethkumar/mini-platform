// `/shared/v1/documents.js`: shows a PDF, a Word, an Excel or a PowerPoint file in a page of a made app (Builder's core/app/fileView.ts).
// It is one file that Mini serves to every app, with Mini's one copy of pdf.js, so an app carries none of it and a fix reaches the
// apps that people have already. Mini's own window takes its pdf.js from here too (tools/build-esbuild.mjs).
//
// What an app calls stays as it is: `miniDocuments.show(options)`. An app made today asks a Mini of next year, and the other way round.
//
// The file is somebody else's. It is only ever drawn or shown as text, never as markup. Nothing in it is followed, run or fetched.
import { pdfjs, workerSource } from "../pdf-engine";
import { OFFICE_ERRORS, isOfficeName, officeReadError } from "../office";
import { isPdf } from "../pdfMark";
import { showOffice } from "./office";
import { showPdf } from "./pdf";
import { CSS } from "./style";

export { pdfjs, workerSource };

export interface ShowOptions {
  name: string;
  bytes: Uint8Array;
  /** What scrolls. It is emptied, and holds the document until `end`. */
  into: HTMLElement;
  /** Shows a sentence in place of the document: it could not be shown, or not any longer. */
  fail(words: string): void;
}
export interface Shown { end(): void }
/** What `showPdf` and `showOffice` are given. */
export interface Stage { into: HTMLElement; el: typeof make; /** False once it is closed. */ on(): boolean; atEnd(fn: () => void): void; /** There is something to see now, in place of the words that it is opening. */ ready(): void }

const WORDS = {
  empty: "This file is empty.",
  damaged: "This file is damaged, so it can't be shown.",
  none: "There is nothing to show in this file. Save it to open it in another app.",
  old: "This file is in an older format or protected with a password. Save it to open it in another app.",
  macro: "This file can run macros, so it isn't shown here.",
  big: "This file is too big to show here. Save it to open it in another app.",
} as const;
const OFFICE_WORDS: Readonly<Record<string, string>> = {
  [OFFICE_ERRORS.empty]: WORDS.empty, [OFFICE_ERRORS.none]: WORDS.none, [OFFICE_ERRORS.macro]: WORDS.macro,
  [OFFICE_ERRORS.old]: WORDS.old, [OFFICE_ERRORS.password]: WORDS.old,
  [OFFICE_ERRORS.tooBig]: WORDS.big, [OFFICE_ERRORS.tooMany]: WORDS.big, [OFFICE_ERRORS.unpackedBig]: WORDS.big,
};

function make(tag: string, cls = "", text = ""): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function show({ name, bytes, into, fail }: ShowOptions): Shown {
  let on = true;
  const ends: (() => void)[] = [];
  const end = () => { if (!on) return; on = false; for (const fn of ends.splice(0)) try { fn(); } catch { /* the others still end */ } into.replaceChildren(); };
  let wait: HTMLElement | null = null;
  const slow = setTimeout(() => { wait = make("div", "say"); wait.append(make("p", "", "Opening the file\u2026")); into.append(wait); }, 250);
  const ready = () => { clearTimeout(slow); wait?.remove(); };
  ends.push(ready);
  const stage: Stage = { into, el: make, ready, on: () => on, atEnd: (fn) => { if (on) ends.push(fn); else fn(); } };
  const stop = (words: string) => { if (!on) return; end(); fail(words); };
  into.replaceChildren(Object.assign(document.createElement("style"), { textContent: CSS }));
  // A whole document read out on its own is no help: a screen reader reads it as the person goes through it.
  into.setAttribute("aria-live", "off");
  void (async () => {
    if (!bytes.length) return stop(WORDS.empty);
    if (isPdf(bytes)) return showPdf(stage, bytes, stop);
    if (!isOfficeName(name)) return stop(WORDS.damaged);
    await showOffice(stage, name, bytes);
  })().catch((e: unknown) => stop(OFFICE_WORDS[officeReadError(e)] ?? WORDS.damaged));
  return { end };
}
