// Which PDFs came from the web (`page.links`, sdk/js/src/pageLinks.ts): the address a PDF was downloaded from, which the Reader keeps
// by workspace and path when the Browser hands a download over (home/home.ts). Read from this device's `storage.kv`, two reads
// however many there are; no PDF is opened, and an address inside a document's own text is not one of these. Pure: the worker reads.
import { type PageLinks, pageLinksCollector } from "@mini/sdk/page-links";
import { MAX_PDFS } from "./home/home";
import { recordRow } from "./kept";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The stored homes that name a page, as `{ path, url, at }`. `readHome` needs `URL`, which a worker has not: the collector checks each address. */
export function webHomes(raw: unknown): { path: string; url: string; at: number }[] {
  if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.pdfs)) return [];
  const seen = new Set<string>();
  return raw.pdfs.slice(0, MAX_PDFS).flatMap((p) => {
    if (!isRecord(p) || typeof p.path !== "string" || seen.has(p.path) || !isRecord(p.web) || typeof p.web.url !== "string") return [];
    seen.add(p.path);
    return [{ path: p.path, url: p.web.url, at: time(p.at) }];
  });
}

/** One row for each such PDF, opening at the page the person reached. `records` are the library's (title, page), as far as it goes back. */
export function pdfPageLinks(home: unknown, records: readonly unknown[], id: (path: string) => string): PageLinks {
  const found = pageLinksCollector();
  const read = new Map(records.flatMap((r) => (isRecord(r) && typeof r.path === "string" ? [[r.path, r] as const] : [])));
  for (const { path, url, at } of webHomes(home)) {
    // The same row Notes gets for a PDF: a path the Reader may not open has none.
    const row = recordRow(read.get(path) ?? { path }, id);
    if (!row) continue;
    const folder = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    const updatedAt = Math.max(at, row.updatedAt ?? 0);
    found.add({ id: row.id, title: row.title, kind: "PDF", ...(folder ? { sub: folder } : {}), ...(updatedAt ? { updatedAt } : {}), open: row.open }, [url]);
  }
  return found.answer();
}
