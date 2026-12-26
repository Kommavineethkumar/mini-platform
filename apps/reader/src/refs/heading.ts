// Whether a PDF has a reference list at all: "References" on a line of its own, in the words and languages papers use for it. By
// itself, so that every PDF pays only for this; the reading of the list (read.ts) is fetched when a page has the heading. Pure.
import type { PageItems } from "../pdf";

const HEADINGS = new Set(["references", "reference", "referencelist", "listofreferences", "referencesandnotes", "referencesandfurtherreading", "bibliography", "selectedbibliography", "bibliographyandreferences", "selectedreferences", "workscited", "literaturecited", "citedliterature", "citedreferences", "referencescited",
  "références", "bibliographie", "literaturverzeichnis", "literatur", "quellenverzeichnis", "referencias", "referenciasbibliográficas", "bibliografía", "referências", "referênciasbibliográficas", "bibliografia", "riferimentibibliografici", "literatuur", "literatura", "参考文献", "참고문헌"]);
const NUMBERING = /^(?:(?:\d{1,2}|[IVX]{1,5}|[A-Z])[.)]?\s+)/;
/** "7. References", "REFERENCES", "R EFERENCES" set in small capitals. */
export function isReferencesHeading(text: string): boolean {
  if (text.length > 48 || /\d$/.test(text)) return false;
  const bare = (s: string) => s.replace(/[^\p{L}]/gu, "").toLowerCase();
  return HEADINGS.has(bare(text)) || HEADINGS.has(bare(text.replace(NUMBERING, "")));
}

/** Pages with "References" on a line of its own, by the text the Reader has read already. Quick: it runs for every PDF. */
export function pagesWithHeading(pages: number, items: (page: number) => PageItems | undefined): number[] {
  const out: number[] = [];
  for (let n = 1; n <= pages; n++) {
    const it = items(n);
    if (!it) continue;
    let line = "";
    for (let i = 0; i < it.strs.length; i++) {
      line += it.strs[i];
      if (!it.eol[i] && i < it.strs.length - 1) continue;
      if (line.length <= 60 && isReferencesHeading(line.replace(/\s+/g, " ").trim())) { out.push(n); break; }
      line = "";
    }
  }
  return out;
}
