// "Put on a board" in an answer's ⋯ menu (docs/design/cross-app-flow.md, "Put on a board from research apps"): the answer's headings
// as groups and its points as stickies in Canvas, then a "Sources" group of what the run read. A point that links to a page the
// run read opens that page again; the rest open the chat. Not offered for an answer too short to spread out, nor (Chat.tsx)
// for a run that used a private tab, ran Incognito or is walled in a Room.
import { boardHandoff, boardLeftOut, boardQuote, boardSections, parseSource, putOnBoard, sourceUrl, type BoardNote, type BoardPutInput, type SourceRef } from "@mini/sdk";
import { siteOf, sourceName } from "../core/sources";
import type { Source } from "../core/types";
import type { Controller } from "./controller";
import { toast, toastError } from "./common";
import { answerTitle } from "./slides";

/** An answer with fewer points than this is one sticky's worth of words: copying it is easier. */
export const BOARD_FROM = 3;

/** The answer without its footnote marks, and without links that are only a number: on a sticky they point at nothing. */
const withoutMarks = (md: string): string => md.replace(/^\s{0,3}\[\^[^\]\s]+\]:.*$/gm, "").replace(/ ?\[\^[^\]\s]+\]/g, "");
const bareNumber = (words: string): boolean => /^\[?\d{1,3}\]?$/.test(words);

const refOf = (s: Source): SourceRef | null => s.ref ?? parseSource({ kind: "page", url: s.url, title: s.title });

/** What the answer puts on a board, or null when it is too short. `sources` are the ones that may leave with it (`keptSources`). `least`: the fewest points worth sending. */
export function answerBoard(chat: { id: string; title: string }, text: string, sources: readonly Source[], least = BOARD_FROM): BoardPutInput | null {
  const sections = boardSections(withoutMarks(text));
  if (sections.reduce((n, s) => n + s.items.length, 0) < least) return null;
  const title = answerTitle(text) ?? (chat.title.trim() || "Answer"), here = parseSource({ kind: "chat", id: chat.id, title: chat.title });
  const read = new Map(sources.flatMap((s) => { const ref = refOf(s); return ref?.kind === "page" ? [[ref.url, ref] as const] : []; }));
  const groups = sections.map((s) => ({
    title: s.title || title,
    items: s.items.map((i): BoardNote => {
      const page = i.links.map((l) => read.get(sourceUrl(l.url) ?? "")).find((r) => !!r);
      const words = i.links.filter((l) => bareNumber(l.words)).reduce((t, l) => t.replace(` ${l.words}`, ""), i.text);
      return { text: i.kind === "quote" ? boardQuote(words) : words, from: page ?? here };
    }),
  }));
  const listed = sources.flatMap((s): BoardNote[] => {
    const from = refOf(s), name = sourceName(s), site = s.url ? siteOf(s.url) : "";
    return from ? [{ text: site && site !== name ? `${name}\n${site}` : name, from }] : [];
  });
  return { from: "agent", title, about: chat.title.trim() && chat.title.trim() !== title ? `From the chat “${chat.title.trim()}”` : "From a chat", groups: [...groups, ...(listed.length ? [{ title: "Sources", items: listed }] : [])] };
}

let sending = false;
/** Open Canvas with it; what kept it here, or what did not fit, is said. */
export async function sendAnswerToBoard(c: Pick<Controller, "mini">, input: BoardPutInput): Promise<void> {
  const put = boardHandoff(input);
  if (!put || sending) return;
  sending = true;
  try {
    const sent = await putOnBoard(c.mini, put);
    if (!sent.ok) toastError(c, sent.message);
    else if (put.left) toast(c, boardLeftOut(put.left));
  } finally { sending = false; }
}
