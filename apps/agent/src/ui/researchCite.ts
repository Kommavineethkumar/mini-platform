// AGT-74 · A Research run's answer as a cited report: the pages the run read, numbered in the order it read them, under the
// answer, and the text that Copy and Save to Notes take (the answer, then "Sources" with one numbered line per page).
// Nothing here reads or sends anything: the sources are the ones the run already kept (`Run.sources`, core/prompt.ts
// `extractSources`), and a source that is not an http(s) address is left out.
import type { Run, Source } from "../core/types";

/** At most this many sources are listed and copied (a run keeps at most a few dozen). */
export const MAX_REPORT_SOURCES = 30;

export interface CitedSource { n: number; url: string; title: string; host: string }

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** The run's sources, numbered from 1, each once (by address), http(s) only. */
export function citedSources(sources: readonly Source[]): CitedSource[] {
  const seen = new Set<string>();
  const out: CitedSource[] = [];
  for (const s of sources) {
    if (!/^https?:\/\//i.test(s.url) || seen.has(s.url)) continue;
    seen.add(s.url);
    const host = hostOf(s.url);
    out.push({ n: out.length + 1, url: s.url, title: s.title?.trim() || host, host });
    if (out.length >= MAX_REPORT_SOURCES) break;
  }
  return out;
}

/** Whether a run's answer is shown as a cited report: a finished Research run with an answer and at least one source. */
export const isResearchReport = (run: Pick<Run, "research" | "status" | "sources">, reply: string): boolean =>
  !!run.research && run.status === "done" && !!reply.trim() && citedSources(run.sources ?? []).length > 0;

/** The report as plain text: the answer, then its numbered sources ("[1] Title — https://…"). */
export function reportText(reply: string, sources: readonly CitedSource[]): string {
  const lines = sources.map((s) => `[${s.n}] ${s.title === s.host ? s.url : `${s.title} — ${s.url}`}`);
  return lines.length ? `${reply.trim()}\n\nSources\n${lines.join("\n")}` : reply.trim();
}
