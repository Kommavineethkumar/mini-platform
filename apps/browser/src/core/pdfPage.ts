// Is this address a PDF? Pure: read from the address alone, for a link nobody has opened yet, and as the first guess for a page.
// A page that is open can say it itself (`PDF_PAGE_SCRIPT`), which openPdf.ts prefers.
import { isWebUrl } from "./url";

/** What the open document says it is: "application/pdf" where the engine draws a PDF itself. */
export const PDF_PAGE_SCRIPT = "String(document.contentType || '')";

/** Sites that show a page about a file at an address ending in the file's name. */
const FILE_PAGES = /^(github\.com|gitlab\.com|bitbucket\.org)$/i;

/** The address names a PDF: a path ending in .pdf, or arXiv's /pdf/ addresses, which have no ending. */
export function isPdfAddress(url: string | undefined): boolean {
  if (!url || !isWebUrl(url)) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  const host = u.hostname.replace(/^www\./, "");
  if (/(^|\.)arxiv\.org$/i.test(host)) return /^\/pdf\/.+/.test(u.pathname);
  if (FILE_PAGES.test(host) && /\/(blob|src)\//.test(u.pathname)) return false;
  // Wikipedia's "File:Report.pdf" is a page about the file.
  return /\.pdf$/i.test(u.pathname) && !/\/[^/]*(File|Datei|Fichier|Archivo):[^/]*$/i.test(decodeURI(u.pathname.replace(/%(?![0-9a-f]{2})/gi, "%25")));
}

/** Worth asking the page itself: an address that has "pdf" in it somewhere, such as /download/pdf?id=4. */
export const mayBePdf = (url: string | undefined): boolean => !!url && isWebUrl(url) && /pdf/i.test(url);
