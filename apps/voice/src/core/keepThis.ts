// "Keep this": the sentence being read becomes a note, a task or an event, with where it is from. Pure.
//
// The way back goes with it in the form each of them reads: Notes keeps a source line it can open again at those words
// (docs/design/sources.md), a task has the title and the address in its notes, and an event has both and a `back` that opens the text
// here at that sentence. A text is kept here for three days at most, so `back` also names the page, PDF, note or chat it came from:
// ids only, never the words.
import { DEST, dataFor, firstLine, whenIn, type Dest, type When } from "@mini/sdk/write-down";
import { parseSource, sourceUrl, type SourceRef } from "@mini/sdk/source";
import type { Readable, ToRead } from "./readAloud";
import { readId } from "./readKept";

export type KeptAs = Exclude<Dest, "ask">;
/** The most sentences that go along before the one that was read, for a person who pressed a moment late. */
export const BEFORE_MAX = 3;

/** Where the text itself came from, or null for pasted words and for apps that have no such place. */
export function sourceOf(what: ToRead): SourceRef | null {
  const p = what.back?.params ?? {}, title = what.title;
  if (what.page) return parseSource({ kind: "page", url: what.page.url, title });
  switch (what.from) {
    case "dev.mini.browser": return parseSource({ kind: "page", url: p.url, title });
    case "dev.mini.reader": return parseSource({ kind: "document", path: p.path, page: p.page, title });
    case "dev.mini.notes": return parseSource({ kind: "note", id: p.noteId, title });
    case "dev.mini.agent": return parseSource({ kind: "chat", id: p.conversationId, title });
    default: return null;
  }
}

/** The words at `at`, with up to `before` sentences before them from the same paragraph's neighbourhood. As they are shown, not as they are spoken. */
export function wordsAt(doc: Pick<Readable, "sentences">, at: number, before = 0): string {
  return doc.sentences.slice(Math.max(0, at - Math.min(BEFORE_MAX, before)), at + 1).map((s) => s.text).join(" ").trim();
}

const CLOCK = /\b(?:noon|midnight)\b|\b(?:at\s+)?\d{1,2}(?:[:.]\d{2})?\s*[ap]\.?m\b\.?|\b\d{1,2}:\d{2}\b|\bat\s+\d{1,2}\b/gi;
/**
 * The day a sentence somebody else wrote names, when it is one that can still come. A text is not a line typed for a calendar: a
 * time with no day ("up at noon"), a day in another year ("on 5 March 1944") and one that is over are part of the story.
 */
export function dayNamed(words: string, now: number): When | undefined {
  const line = firstLine(words), when = whenIn(line, now), today = new Date(now);
  if (!when || !whenIn(line.replace(CLOCK, " "), now)) return undefined;
  const [y = 0, m = 1, d = 1] = when.start.slice(0, 10).split("-").map(Number);
  if (new Date(y, m - 1, d, 23, 59).getTime() < today.getTime()) return undefined;
  const years = line.match(/\b(?:1\d{3}|20\d{2})\b/g);
  return years && !years.includes(String(y)) ? undefined : when;
}

/** The view params that open this text here again, at that sentence. */
export interface Listen { id: string; at: number; source?: SourceRef }
export function listenBack(what: ToRead, at: number): { view: "main"; params: { listen: Listen } } {
  const s = sourceOf(what);
  // No title and no quote: ids only.
  const place = s && (s.kind === "page" ? { kind: s.kind, url: s.url } : s.kind === "document" ? { kind: s.kind, path: s.path, ...(s.page ? { page: s.page } : {}) } : s.kind === "file" ? { kind: s.kind, path: s.path } : { kind: s.kind, id: s.id });
  return { view: "main", params: { listen: { id: readId(what), at, ...(place ? { source: place as SourceRef } : {}) } } };
}
/** The same read back: it comes from whoever opened this view, so it is checked field by field. */
export function readListen(params: unknown): Listen | null {
  const l = (params as { listen?: unknown } | null | undefined)?.listen as { id?: unknown; at?: unknown; source?: unknown } | null | undefined;
  if (!l || typeof l !== "object" || typeof l.id !== "string" || !/^[a-z0-9]{4,20}$/.test(l.id)) return null;
  const source = parseSource(l.source);
  return { id: l.id, at: Number.isSafeInteger(l.at) && (l.at as number) >= 0 ? (l.at as number) : 0, ...(source ? { source } : {}) };
}

const label = (s: string) => s.replace(/\s+/g, " ").trim().replace(/\[/g, "(").replace(/\]/g, ")").slice(0, 200);

/** The intent and its data for `words`, read at `at` in `what`. `name`: what the text is called here. */
export function keepRequest(to: KeptAs, words: string, what: ToRead, name: string, at: number, now: number): { intent: string; data: Record<string, unknown> } {
  const s = sourceOf(what), base = dataFor(to, words, dayNamed(words, now)), intent = DEST[to].intent;
  const url = s?.kind === "page" ? sourceUrl(s.url) : null;
  if (to === "note") {
    const quote = words.split("\n").map((l) => `> ${l}`).join("\n");
    // Notes writes the source line of a page itself, from its address.
    if (url) return { intent, data: { text: quote, url, sourceTitle: name, app: "Browser" } };
    const from = s?.kind === "document" ? [label(name), s.page ? `${s.path}, page ${s.page}` : s.path, "via Reader"] : what.title || what.from ? [label(name), s?.kind === "note" ? "via Notes" : s?.kind === "chat" ? "via Agent" : "via Voice"] : [];
    return { intent, data: { text: from.length ? `${quote}\n\n> — Source: ${from.join(" · ")}` : quote } };
  }
  const about = what.title || what.from ? `From “${name}”${s?.kind === "document" && s.page ? `, page ${s.page}` : ""}${url ? `\n${url}` : ""}` : "";
  const notes = [typeof base.notes === "string" ? base.notes : "", about].filter(Boolean).join("\n\n");
  return { intent, data: { ...base, ...(notes ? { notes } : {}), ...(to === "event" && url ? { url } : {}), back: listenBack(what, at) } };
}
