// Which references of a file are PDFs the person has, and which are not: by DOI or arXiv id, by the name of the file that lay beside
// it in the other program, or by its whole title. Only a sure match counts; a title like "Introduction" is none. Pure.
import { citeKey, type CiteDetails } from "@mini/sdk/cite";
import { basename } from "../policy";
import { plainTitle, telling, type OwnPdf } from "../refs/next";
import type { FileRef } from "./bibtex";

export interface Match { ref: FileRef; path: string }
export interface Matched { matches: Match[]; rest: FileRef[]; /** References that are in the file more than once. */ again: number }

/** The one work: its id, else its title with its first author and year. */
export function refKey(d: CiteDetails): string {
  const id = citeKey({ ...(d.doi ? { doi: d.doi } : {}), ...(d.arxiv ? { arxiv: d.arxiv } : {}) });
  return id || `title:${plainTitle(d.title ?? "")}|${plainTitle(d.authors?.[0]?.split(",")[0] ?? "")}|${d.year ?? ""}`;
}

const nameOf = (file: string): string => basename(file).normalize("NFC").toLowerCase();
const arxivIn = (d: Pick<CiteDetails, "arxiv" | "doi">): string | undefined => (d.arxiv ?? /^10\.48550\/arxiv\.(.+)$/i.exec(d.doi ?? "")?.[1])?.toLowerCase();

export function matchRefs(refs: readonly FileRef[], own: readonly OwnPdf[]): Matched {
  const byId = new Map<string, OwnPdf>(), byName = new Map<string, OwnPdf | null>(), byTitle = new Map<string, OwnPdf | null>();
  const put = (m: Map<string, OwnPdf | null>, k: string, p: OwnPdf): void => { if (k) m.set(k, m.has(k) && m.get(k)?.path !== p.path ? null : p); };
  for (const p of own) {
    const arxiv = arxivIn(p);
    if (p.doi) byId.set(`doi:${p.doi.toLowerCase()}`, p);
    if (arxiv) byId.set(`arxiv:${arxiv}`, p);
    put(byName, nameOf(p.path), p);
    // "Lee 2020 - Tides and harbours.pdf": what Zotero and Mendeley call a file, with the title last.
    const file = basename(p.path).replace(/\.pdf$/i, "");
    for (const t of new Set([plainTitle(p.title), plainTitle(file), plainTitle(file.split(" - ").pop() ?? "")])) if (telling(t)) put(byTitle, t, p);
  }
  /** Two ids that say these are two works. */
  const other = (d: CiteDetails, p: OwnPdf): boolean => {
    const a = arxivIn(d), b = arxivIn(p);
    return (!!d.doi && !!p.doi && d.doi.toLowerCase() !== p.doi.toLowerCase() && !(a && a === b)) || (!!a && !!b && a !== b);
  };
  const seen = new Set<string>(), taken = new Set<string>(), out: Matched = { matches: [], rest: [], again: 0 };
  const find = ({ details: d, files }: FileRef): OwnPdf | null => {
    const arxiv = arxivIn(d), id = (d.doi && byId.get(`doi:${d.doi.toLowerCase()}`)) || (arxiv && byId.get(`arxiv:${arxiv}`));
    if (id) return id;
    const near = [...files.map((f) => byName.get(nameOf(f))), byTitle.get(plainTitle(d.title ?? ""))];
    return near.find((p): p is OwnPdf => !!p && !other(d, p)) ?? null;
  };
  for (const ref of refs) {
    const key = refKey(ref.details);
    if (seen.has(key)) { out.again++; continue; }
    seen.add(key);
    const pdf = find(ref);
    if (pdf && !taken.has(pdf.path)) { taken.add(pdf.path); out.matches.push({ ref, path: pdf.path }); } else if (pdf) out.again++; else out.rest.push(ref);
  }
  return out;
}
