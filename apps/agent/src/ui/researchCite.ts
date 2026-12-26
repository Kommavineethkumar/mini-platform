// AGT-74 · A Research run's answer and its recorded sources, numbered under the answer (what was read first), and the text that
// Copy report takes (the answer, then "Sources" with one numbered line per page). Save to Notes writes the same ones as
// Markdown (notesFromChat.ts).
// Nothing here reads or sends anything: the sources are the ones the run already kept (`Run.sources`, core/sources.ts), and
// one that is neither an http(s) address nor a PDF, note or chat is left out.
import { shownSources, siteOf, sourceName, type PagesRead } from "../core/sources";
import type { Run, Source, Step } from "../core/types";

/** At most this many sources are listed and copied (a run keeps at most a few dozen). */
export const MAX_REPORT_SOURCES = 30;

export interface CitedSource { n: number; url?: string; title: string; host: string; /** The recorded source, for opening it and saying how it was met. */ source: Source }

/** The run's sources, numbered from 1, each once: what was read first, then what was opened or found. A page only linked to is left out. */
export function citedSources(sources: readonly Source[], steps: readonly Step[] = []): CitedSource[] {
  const { read, other } = shownSources({ sources, steps });
  return [...read, ...other.filter((s) => s.how !== "linked")].slice(0, MAX_REPORT_SOURCES)
    .map((s, i) => ({ n: i + 1, ...(s.url ? { url: s.url } : {}), title: sourceName(s), host: s.url ? siteOf(s.url) : "", source: s }));
}

/**
 * What the report can say about a source's text. A long page's step keeps only its start, so "Saved page text" would claim too
 * much and "not confirmed" too little: its words were read. Never proof that the answer is right.
 */
export function textKept(s: Source, pages: PagesRead): string {
  if (s.attached) return "You attached it";
  if (s.ref) return s.how === "opened" ? "Opened, text not read" : s.ref.kind === "document" ? "Read in Reader" : "Read";
  const url = s.url ?? "";
  if (pages.whole.has(url)) return "Saved page text";
  if (pages.cut.has(url)) return "Read, too long to save in full";
  return s.how === "read" ? "Read" : s.how === "opened" ? "Opened, text not read" : s.how === "found" ? "Found in a search, not opened" : "Page text not confirmed";
}

/** Whether a run's answer is shown as a cited report: a finished Research run with an answer and at least one source. */
export const isResearchReport = (run: Pick<Run, "research" | "status" | "sources"> & Partial<Pick<Run, "steps">>, reply: string): boolean =>
  !!run.research && run.status === "done" && !!reply.trim() && citedSources(run.sources ?? [], run.steps).length > 0;

/** The cited sources that go with a copied or saved report: the ones that were read. They come first, so their numbers are the ones shown. */
export const readOnes = (sources: readonly CitedSource[]): CitedSource[] => sources.filter(({ source: s }) => !s.how || s.how === "read");

/** The report as plain text: the answer, then its numbered sources ("[1] Title — https://…"). */
export function reportText(reply: string, sources: readonly CitedSource[]): string {
  const where = (s: CitedSource) => s.url ?? (s.source.ref?.kind === "document" ? s.source.ref.path : "");
  const lines = readOnes(sources).map((s) => `[${s.n}] ${s.title === s.host ? where(s) : [s.title, where(s)].filter(Boolean).join(" — ")}`);
  return lines.length ? `${reply.trim()}\n\nSources\n${lines.join("\n")}` : reply.trim();
}
