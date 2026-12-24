// "Send to…": the passage a person selected, or the excerpts they keep (Study), as Markdown for an app they pick. Each says where it
// is from, as Copy citation and Copy excerpts do, and the way back opens the PDF at the page. A PDF picked from the computer has no
// path, so it has no way back; excerpts from several PDFs have none either. Nothing else goes along: not the page around the
// passage, another page, or a review's comments. Pure.
import { sendTextRequest, sendTitle } from "@mini/sdk/sendTo";
import { MAX_SHARED_TEXT } from "./notesHandoff";
import { excerptWords, countOf, excerptsMarkdown, type ShareDoc } from "./study/share";

export interface SendDoc { title: string; path: string }
/** The words, already in paragraphs where the Reader could tell them, and the first page they are on. */
export interface Passage { text: string; from: number }

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const back = (d: SendDoc, page?: number) => (d.path ? { view: "main", params: { path: d.path, ...(page ? { page } : {}) } } : null);

/** The words with the breaks a page puts at its margin taken out: one line a paragraph. An empty line is a new paragraph. */
const paragraphsOf = (text: string) => text.slice(0, MAX_SHARED_TEXT).split(/\n[ \t]*\n/).map(oneLine).filter(Boolean);
export const plainPassage = (text: string): string => paragraphsOf(text).join("\n\n");

/** `label` is the page as the PDF numbers it: the citation's own "Title, p. 12". */
export function passageRequest(d: SendDoc, passage: Passage, label: string) {
  const paragraphs = paragraphsOf(passage.text);
  if (!paragraphs.length) return null;
  return sendTextRequest({ text: `${paragraphs.map((p) => `> ${p}`).join("\n>\n")}\n\n[${oneLine(label)}]`, title: sendTitle(label), back: back(d, passage.from) });
}

/** Excerpts, exactly as "Copy excerpts" writes them. */
export function excerptsRequest(docs: readonly ShareDoc[]) {
  const n = countOf(docs), only = docs.length === 1 ? docs[0] : undefined;
  if (!n) return null;
  const from = only ? only.title || only.path : `${docs.length} PDFs`;
  return sendTextRequest({ text: excerptsMarkdown(docs), title: sendTitle(`${excerptWords(n)} from ${from}`), back: only ? back(only) : null });
}
