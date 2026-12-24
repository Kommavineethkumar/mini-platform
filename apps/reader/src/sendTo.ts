// "Send to…": the passage a person selected, or the excerpts they keep of a PDF (Study), as Markdown for an app they pick. Each says
// where it is from, as Copy citation does, and the way back opens the PDF at the page. A PDF picked from the computer has no path,
// so it has no way back. Nothing else goes along: not the page around the passage, another page, or a review's comments. Pure.
import { sendTextRequest, sendTitle } from "@mini/sdk/sendTo";
import { MAX_SHARED_TEXT } from "./notesHandoff";
import type { MapBranch, MapCard } from "./study/model";

export interface SendDoc { title: string; path: string }
export interface Passage { text: string; page: number }

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const back = (d: SendDoc, page?: number) => (d.path ? { view: "main", params: { path: d.path, ...(page ? { page } : {}) } } : null);

/** `label` is the page as the PDF numbers it: the citation's own "Title, p. 12". */
export function passageRequest(d: SendDoc, passage: Passage, label: string) {
  // A page breaks its lines at the margin, not where a sentence ends; an empty line is a new paragraph.
  const paragraphs = passage.text.slice(0, MAX_SHARED_TEXT).split(/\n[ \t]*\n/).map(oneLine).filter(Boolean);
  if (!paragraphs.length) return null;
  return sendTextRequest({ text: `${paragraphs.map((p) => `> ${p}`).join("\n>\n")}\n\n[${oneLine(label)}]`, title: sendTitle(label), back: back(d, passage.page) });
}

/** A study: its chapters, and under each the excerpts with the person's own words, hung as they hung them. */
export function studyRequest(d: SendDoc, map: readonly MapBranch[], pageLabel: (page: number) => string) {
  const card = (c: MapCard, depth: number): string[] => {
    const pad = "  ".repeat(depth), note = oneLine(c.excerpt.note);
    return [`${pad}- “${oneLine(c.excerpt.quote)}” (p. ${pageLabel(c.excerpt.page)})`, ...(note ? [`${pad}  ${note}`] : []), ...c.children.flatMap((k) => card(k, depth + 1))];
  };
  const parts = map.filter((b) => b.cards.length).map((b) => [b.title ? `## ${oneLine(b.title)}\n` : "", ...b.cards.flatMap((c) => card(c, 0))].filter(Boolean).join("\n"));
  return parts.length ? sendTextRequest({ text: parts.join("\n\n"), title: sendTitle(`Excerpts from ${d.title}`), back: back(d) }) : null;
}

/** The words selected on the pages, and the first page they are on; null when the selection is somewhere else or empty. */
export function pickedPassage(stage: HTMLElement | null): Passage | null {
  const sel = stage?.ownerDocument.getSelection();
  if (!stage || !sel?.anchorNode || !sel.focusNode || sel.isCollapsed) return null;
  const pageOf = (node: Node) => {
    const at = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(".page[data-page], .rpage[data-page]");
    return at && stage.contains(at) ? Number(at.dataset.page) : 0;
  };
  const text = String(sel).trim(), page = Math.min(pageOf(sel.anchorNode), pageOf(sel.focusNode));
  return text && page > 0 ? { text, page } : null;
}
