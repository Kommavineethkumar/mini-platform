// An answer of the Agent put back in the note its sources were gathered in ("Put in the note", docs/design/cross-app-flow.md "Ask
// about these sources"). It comes as view params beside `noteId`: `{ answer: { v: 1, id, at, text, sources }, kinFrom }`. Mini's shell
// stamps `kinFrom` with the app that opened the view, so only the Agent's own press adds to a note; another app's is left alone.
// Pure: what it reads is untrusted and cut to size, and what it writes is plain Markdown with one source line for each place, as
// every other source in a note (sources/parse.ts reads them back).
import { parseSource, sourceKey, sourceLabel, type SourceRef } from "@mini/sdk";
import { KIN_SOURCE_FIELD, kinSourceOf } from "@mini/types";
import { appendBlock } from "../capture/capture";
import { MAX_TEXT } from "../core";
import { blockPlace, captureOf } from "../gather/edit";
import { insertQuote } from "../seams";

const AGENT = "dev.mini.agent";
/** View params come back with a restored window: an answer this old is not put in again. */
export const ANSWER_LASTS = 2 * 60_000;
const SOURCES_MOST = 20;

export interface Answer { id: string; text: string; sources: SourceRef[] }
export type AnswerRead = { ok: true; answer: Answer } | { ok: false; reason: string } | null;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The answer in the view params, a sentence when it cannot be used, or null when they carry none from the Agent. */
export function readAnswer(params: unknown, now: number): AnswerRead {
  const p = rec(params), a = rec(p?.answer);
  if (!p || !a || kinSourceOf({ [KIN_SOURCE_FIELD]: p[KIN_SOURCE_FIELD] })?.appId !== AGENT) return null;
  const text = typeof a.text === "string" ? a.text.replace(/\r\n?/g, "\n").trim() : "";
  if (a.v !== 1 || typeof a.id !== "string" || !/^[a-z0-9]{8,40}$/.test(a.id) || !text) return { ok: false, reason: "Notes could not read the answer. Try again from the Agent." };
  if (typeof a.at !== "number" || !Number.isFinite(a.at) || Math.abs(now - a.at) > ANSWER_LASTS) return null;
  const by = new Map((Array.isArray(a.sources) ? a.sources : []).slice(0, SOURCES_MOST).flatMap((s) => { const ref = parseSource(s); return ref && ref.kind !== "chat" ? [[sourceKey(ref), ref] as const] : []; }));
  return { ok: true, answer: { id: a.id, text, sources: [...by.values()] } };
}

const VIA: Record<SourceRef["kind"], string> = {
  page: "Browser", document: "Reader", note: "Notes", chat: "Agent", task: "Board", event: "Schedule", file: "Files", board: "Canvas", session: "Creative", app: "Builder",
};
const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;

/** One place as the line Notes keeps it in. In a note other people read a PDF or a file is its title, never its path. */
function lineOf(s: SourceRef, shared: boolean): string {
  if (s.kind === "note" || s.kind === "chat") {
    const title = (s.title ?? "A note").replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim();
    return `> — Source: ${shared || !s.title ? title : `[[${title}]]`} · via ${VIA[s.kind]}`;
  }
  if (s.kind === "file") {
    const title = (s.title ?? "").replace(/\s+/g, " ").trim();
    return `> — Source: ${shared ? title || fileOf(s.path) : [title, s.path].filter(Boolean).join(" · ")} · via ${VIA.file}`;
  }
  if (s.kind !== "page" && s.kind !== "document") return `> — Source: ${sourceLabel({ ...s, title: s.title?.replace(/\s+/g, " ").trim() || undefined })} · via ${VIA[s.kind]}`;
  const title = s.title ?? (s.kind === "document" ? fileOf(s.path) : "");
  return appendBlock(captureOf({ key: "", kind: "web", words: "", cut: false, title, place: s, via: VIA[s.kind], at: 0, private: false }, shared), "bookmark", "");
}

/** The answer as the note keeps it: its text, then its sources. */
export const answerBlock = (a: Pick<Answer, "text" | "sources">, shared: boolean): string =>
  [a.text, a.sources.map((s) => lineOf(s, shared)).join("\n>\n")].filter(Boolean).join("\n\n");

/** The note with it: after the paragraph at `caret`, before a source list that closes the note. Null when it would be too long. */
export function withAnswer(draft: string, caret: number, block: string): ReturnType<typeof insertQuote> | null {
  const put = insertQuote(draft, blockPlace(draft, caret), block);
  return put.draft.length > MAX_TEXT ? null : put;
}
