// A file of references before anything is kept: which are PDFs here and get their details from it, which have them already, and which
// could go on a reading list. The preview and the import both come from here. Pure but for reading the files handed in.
import { leftParts, type Found, type Reasons } from "@mini/bring/found";
import { kindOfText, REFERENCES_TOGETHER } from "@mini/bring/kinds";
import { referenceFile } from "@mini/bring/readings";
import { decodeText, FileRefusal, megabytes, readBytes } from "@mini/bring/text";
import type { CiteDetails, CiteStyle } from "@mini/sdk/cite";
import { basename } from "../policy";
import { readingList, type ListTarget, type OwnPdf } from "../refs/next";
import { readBibtex, type FileRef, type RefsRead } from "./bibtex";
import { refMark, type RefsKept, type Standing } from "./keep";
import type { Match, Matched } from "./match";
import { readRis } from "./ris";

export const REFS_BYTES = 40 * 1024 * 1024;
export const ACCEPT_REFS = ".bib,.bibtex,.ris,.txt";

/** Whether this file is references and not a PDF: by its start, whatever it is called. */
export async function isRefsFile(file: Pick<File, "name" | "slice" | "size">): Promise<boolean> {
  if (/\.pdf$/i.test(file.name)) return false;
  try { return kindOfText(file.name, decodeText(new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer())), false).together === REFERENCES_TOGETHER; } catch { return false; }
}

export interface RefsFile { name: string; read: RefsRead }
export async function readRefsFiles(files: readonly Pick<File, "name" | "size" | "arrayBuffer">[]): Promise<RefsFile> {
  const read: RefsRead = { refs: [], left: [] };
  for (const file of files) {
    if (file.size > REFS_BYTES) throw new FileRefusal(`This file is larger than ${megabytes(REFS_BYTES)}.`, "too-big");
    const text = decodeText(await readBytes(file, REFS_BYTES)), kind = referenceFile(text, file.name);
    if (!kind) throw new FileRefusal("There are no references in this file that Reader can read. In Zotero, Mendeley or EndNote, export them as BibTeX or RIS.", "damaged");
    const one = kind === "ris" ? readRis(text) : readBibtex(text);
    read.refs.push(...one.refs); read.left.push(...one.left);
  }
  return { name: files.length === 1 ? files[0]?.name ?? "" : `${files.length} files`, read };
}

export interface Here { file: RefsFile; own: readonly OwnPdf[]; /** PDFs of the folder Reader knows only the name of. */ unread?: number; matched: Matched; standing: readonly Standing[]; kept: RefsKept }
export interface Choices { /** Make a reading list of the ones with no PDF here. Unset: only when there is nothing else to do. */ list?: boolean; style: CiteStyle }
export interface RefsPlan extends Found { fills: Match[]; /** The ones that could be listed. */ rest: FileRef[]; listing: boolean; list: { target: ListTarget; marks: string[] } | null }

const LEFT: Reasons<"broken" | "untitled"> = { broken: ["can’t be read", "can’t be read"], untitled: ["has no title", "have no title"] };
const SAMPLE = 5;
const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
/** What a reference reads as where its parts cannot be put in a style. */
const asText = (d: CiteDetails): string => [d.authors?.join(", "), d.title, d.year].filter(Boolean).join(". ");

export function planRefs({ file, unread = 0, matched, standing, kept }: Here, choices: Choices): RefsPlan {
  const fills = matched.matches.filter((_, i) => standing[i] === "new"), of = (s: Standing): number => standing.filter((x) => x === s).length, same = of("same"), own = of("own");
  const before = new Set(kept.listed), rest = matched.rest.filter((r) => !before.has(refMark(r.details))), listed = matched.rest.length - rest.length;
  const listing = rest.length > 0 && (choices.list ?? !fills.length);
  const note = listing ? readingList(rest.map((r) => ({ text: asText(r.details), parts: r.details, sure: true as const })), choices.style, { title: basename(file.name), path: "", page: 1 }) : null;
  const sent = note ? rest.length - note.left : 0, all = matched.matches.length + matched.rest.length;
  const shown = fills.length ? fills.map((m): [string, string] => [m.ref.details.title ?? basename(m.path), basename(m.path)]) : (listing ? rest : []).map((r): [string, string] => [r.details.title ?? asText(r.details), r.details.year ?? ""]);
  return {
    fills, rest, listing, list: note && { target: note.target, marks: rest.slice(0, sent).map((r) => refMark(r.details)) }, adds: fills.length + sent, counted: "Line",
    message: !all ? "There are no references to bring in from this file." : `${count(all, "reference")}. ${matched.matches.length ? `${matched.matches.length === 1 ? "1 is a PDF" : `${matched.matches.length.toLocaleString("en")} are PDFs`} you have.` : "None is a PDF you have yet."}`,
    sample: shown.slice(0, SAMPLE),
    notes: [
      ...(shown.length > SAMPLE ? [`And ${(shown.length - SAMPLE).toLocaleString("en")} more.`] : []),
      ...(fills.length ? [`${fills.length === 1 ? "That PDF gets" : `${fills.length.toLocaleString("en")} PDFs get`} the author, year and the rest from here, for citing.`] : []),
      ...(same ? [`${count(same, "PDF")} ${same === 1 ? "has" : "have"} these details already.`] : []),
      ...(own ? [`${count(own, "PDF")} ${own === 1 ? "keeps" : "keep"} the details you typed.`] : []),
      ...(listed ? [`${listed.toLocaleString("en")} went on a reading list before, so ${listed === 1 ? "it is" : "they are"} not listed again.`] : []),
      ...(matched.again ? [`${matched.again.toLocaleString("en")} ${matched.again === 1 ? "is a repeat" : "are repeats"} and ${matched.again === 1 ? "is" : "are"} left out.`] : []),
      ...(note ? [`Notes opens with ${fills.length ? "the others as " : ""}a reading list, each with a box to tick and its link. You save it there.${note.left ? ` One note holds ${sent.toLocaleString("en")} of them. Bring the file in again for the rest.` : ""}`] : []),
      ...(unread && rest.length ? [`Reader knows ${count(unread, "PDF")} in your folder by name only. Open ${unread === 1 ? "it" : "them"} once, then import again, to match ${unread === 1 ? "it" : "them"} by title.`] : []),
    ],
    ...leftParts(file.read.left, LEFT, ["entry", "entries"]),
  };
}

export function addWords(p: Pick<RefsPlan, "fills" | "list">): string {
  const n = p.list?.marks.length ?? 0;
  return !p.fills.length ? `List ${n.toLocaleString("en")} in Notes` : `Add details to ${count(p.fills.length, "PDF")}`;
}
