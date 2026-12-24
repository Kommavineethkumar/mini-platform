// "Ask about these": a question for exactly the sources a person has gathered, from the note or the board they gathered them on
// (docs/design/cross-app-flow.md, "Ask about these sources"). Notes and Canvas say what the sources are and which words were kept
// from each; this makes the one hand-off the Agent reads: its own attachments, one for each page or PDF, each with `from`. Nothing
// is sent to a model: the Agent opens with them on a new message and the person writes the question.
//
//   const ask = askSources({ askedIn: { app: "notes", id, title }, sources: [{ from, quotes: [{ text, page: 3 }] }] });
//   if (ask) { const opened = await openAsk(mini, ask); if (!opened.ok) say(opened.message); else if (ask.left) say(ask.left); }
//
// Two fields say that it is such a set. `askedIn` (beside the attachments) is where they were gathered, so the answer can go back
// there; with it the Agent answers from the attached sources alone. `part` (on an attachment) is how much of the source is in it: the
// kept words, or `bare` when none were. The Agent reads the rest itself where it can, and says on each what it has.
// Everything but `openAsk` is pure. A private tab is never in `sources`: the app leaves it out before it calls this.
import * as MINI from "@mini/types/appIds";
import { cutWords } from "./boardHandoff";
import { parseSource, sourceKey, sourceLabel, type SourceRef } from "./source";

/** The Agent takes six attachments a message, of 40,000 characters each (apps/agent/src/core/launch.ts). */
export const ASK_LIMITS = { sources: 6, text: 30_000, title: 120 } as const;

/** Where the sources were gathered. A note not saved yet has no id, and nothing can go back to it. */
export type AskedIn = { app: "notes"; id?: string; title: string } | { app: "canvas"; title: string };
/** How much of a source an attachment holds, as the sender says it: one quote, several, or only its name. */
export type AskedPart = "quote" | "quotes" | "bare";
export const ASKED_PARTS: readonly AskedPart[] = ["quote", "quotes", "bare"];

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being taken out
const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();

/** `askedIn` as another app sent it, or null. The Agent reads it with this. */
export function parseAskedIn(raw: unknown): AskedIn | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { app?: unknown; id?: unknown; title?: unknown };
  const title = cutWords(typeof r.title === "string" ? oneLine(r.title) : "", ASK_LIMITS.title);
  if (r.app === "canvas") return { app: "canvas", title };
  if (r.app !== "notes") return null;
  return { app: "notes", title, ...(typeof r.id === "string" && /^[\x21-\x7e]{1,200}$/.test(r.id) ? { id: r.id } : {}) };
}

/** Words kept from a source, and the page of the PDF they are on. */
export interface AskQuote { text: string; page?: number }
export interface AskSource {
  /** The place; without one (words only one app keeps) `title` names it. */
  from: SourceRef | null; title?: string;
  quotes: readonly AskQuote[];
}
export interface AskAttachment { kind: "page" | "file" | "text"; title: string; text: string; from?: SourceRef; part?: AskedPart }
export interface AskSourcesInput {
  askedIn: AskedIn;
  sources: readonly AskSource[];
  /** Words of the person's own beside the sources (what the shapes of a board say): one attachment, ahead of them. */
  own?: { title: string; text: string } | null;
}
export interface Ask {
  /** The view params for the Agent. */
  params: { source: "sources"; askedIn: AskedIn; attachments: AskAttachment[] };
  count: number;
  /** What was left out, in words for the person, or "" when all of it goes. */
  left: string;
}

/** The kept words as the Agent and its checks read them: "[Page 3]" over a PDF's, as in the text of a whole one. */
function quotesText(quotes: readonly AskQuote[]): { text: string; count: number; dropped: number } {
  const out: string[] = [];
  let size = 0, count = 0, dropped = 0, page: number | undefined;
  for (const q of quotes) {
    const words = q.text.replace(/\r\n?/g, "\n").trim();
    if (!words) continue;
    const block = `${q.page && q.page !== page ? `[Page ${q.page}]\n` : ""}“${cutWords(words, ASK_LIMITS.text - 200)}”`;
    if (dropped || size + block.length > ASK_LIMITS.text) { dropped++; continue; }
    out.push(block);
    size += block.length + 2; count++; page = q.page;
  }
  return { text: out.join("\n\n"), count, dropped };
}

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

/**
 * The hand-off for these sources, or null when there is nothing in them to ask about. Each place goes once with all its quotes, in
 * the order given. A page with no words kept from it is left out: the Agent opens no page for this. A PDF, a file or a note goes without
 * words, since the Agent can read it.
 */
export function askSources({ askedIn, sources, own }: AskSourcesInput): Ask | null {
  const by = new Map<string, { from: SourceRef | null; title: string; quotes: AskQuote[] }>();
  sources.forEach((s, i) => {
    const from = parseSource(s.from), key = from ? sourceKey(from) : `words:${i}`, had = by.get(key);
    const quotes = s.quotes.flatMap((q) => (q.text.trim() ? [{ text: q.text, ...(q.page && from?.kind === "document" ? { page: q.page } : {}) }] : []));
    if (!had) { by.set(key, { from, title: oneLine(s.title ?? from?.title ?? ""), quotes }); return; }
    had.title ||= oneLine(s.title ?? from?.title ?? "");
    const said = new Set(had.quotes.map((q) => oneLine(q.text)));
    had.quotes.push(...quotes.filter((q) => !said.has(oneLine(q.text))));
  });
  const usable = [...by.values()].filter((s) => s.quotes.length || s.from?.kind === "document" || s.from?.kind === "note" || s.from?.kind === "file");
  const bare = by.size - usable.length, room = ASK_LIMITS.sources - (own?.text.trim() ? 1 : 0);
  const kept = usable.slice(0, room), over = usable.length - kept.length;
  if (!kept.length) return null;
  let dropped = 0;
  const attachments = kept.map(({ from, title, quotes }): AskAttachment => {
    const said = quotesText(quotes);
    dropped += said.dropped;
    // The place goes at the first quote's words, which is where its chip opens.
    const page = quotes[0]?.page ?? (from?.kind === "document" ? from.page : undefined);
    const place = from && parseSource({ ...from, ...(title ? { title } : {}), ...(page ? { page } : {}), ...(quotes[0] ? { quote: quotes[0].text } : {}) });
    const name = title || (from ? sourceLabel(from.kind === "document" ? { ...from, page: undefined } : from) : "Something you kept");
    return {
      kind: from?.kind === "page" ? "page" : from?.kind === "document" || from?.kind === "file" ? "file" : "text", title: name,
      text: said.text || name, ...(place ? { from: place } : {}), part: said.count > 1 ? "quotes" : said.count ? "quote" : "bare",
    };
  });
  const left = [
    over ? `${many(over, "source", "sources")} did not fit: a question takes ${room}.` : "",
    bare ? `${many(bare, "page has", "pages have")} no words kept here, so ${bare === 1 ? "it was" : "they were"} left out.` : "",
    dropped ? `${many(dropped, "quote", "quotes")} did not fit.` : "",
  ].filter(Boolean).join(" ");
  return {
    params: { source: "sources", askedIn, attachments: [...(own?.text.trim() ? [{ kind: "text" as const, title: own.title, text: own.text }] : []), ...attachments] },
    count: kept.length, left,
  };
}

const AGENT = MINI.agent;
/** The little this needs of `mini`, so a test can stand in for the shell. */
export interface AskHost {
  request(method: string, path: string): Promise<unknown>;
  ui: { openView(o: { app: string; view: string; slot?: "sidebar-panel"; params?: unknown }): void };
}
export const NO_AGENT = "The Agent is not installed here. Install it from the Library, then try again.";
export const AGENT_OFF = "The Agent is turned off. Turn it on in the Library, then try again.";

/** Open the Agent beside what is on screen with them, or say in words why not. The shell does not say whether an open worked, so the apps are asked first. */
export async function openAsk(host: AskHost, ask: Pick<Ask, "params">): Promise<{ ok: true } | { ok: false; message: string }> {
  const apps = await host.request("GET", "/api/v1/apps?context=current").catch(() => null);
  if (Array.isArray(apps)) {
    const agent = apps.find((a: { id?: unknown } | null) => a?.id === AGENT) as { enabled?: unknown } | undefined;
    if (!agent) return { ok: false, message: NO_AGENT };
    if (agent.enabled === false) return { ok: false, message: AGENT_OFF };
  }
  try {
    host.ui.openView({ app: AGENT, view: "panel", slot: "sidebar-panel", params: ask.params });
    return { ok: true };
  } catch { return { ok: false, message: "The Agent could not be opened. Try again." }; }
}
