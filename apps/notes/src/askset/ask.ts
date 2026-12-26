// "Ask about these" in Notes: the pages and PDFs of the open note ("Sources in this note"), or the ones ticked in "Your sources", as
// one question for the Agent (sdk/js/src/askSources.ts). It opens beside the note with them attached and the person writes the
// question there. Only what the row or the note says goes along: the quotes and the place, never the rest of the note.
import { askSources, mini, openAsk, type AskedIn, type AskSource, type AskSourcesInput } from "@mini/sdk";
import { saidWords } from "../gather/edit";
import type { Gathered } from "../gather/model";
import type { ListedSource } from "../sources/list";

/** The note's own sources, each with the quotes taken from it. */
export const fromListed = (sources: readonly ListedSource[]): AskSource[] => sources.map((s) => ({
  from: s.open, title: s.title,
  quotes: s.quotes.map((q) => ({ text: q.quote.text, ...(q.open.kind === "document" && q.open.page ? { page: q.open.page } : {}) })),
}));

/** Ticked rows of "Your sources". Words only one app keeps go under what that app calls them. */
export const fromGathered = (rows: readonly Gathered[]): AskSource[] => rows.map((g) => ({
  from: g.place, title: g.title,
  quotes: g.words ? [{ text: saidWords(g), ...(g.place?.kind === "document" && g.place.page ? { page: g.place.page } : {}) }] : [],
}));

let asking = false;
/** Open the Agent with them. What kept it here, or what was left out, is said. */
export async function askAbout(note: () => Promise<{ id?: string; title: string } | null>, sources: AskSourcesInput["sources"]): Promise<boolean> {
  if (asking) return false;
  asking = true;
  try {
    const at = await note();
    if (!at) return false;
    const askedIn: AskedIn = { app: "notes", title: at.title, ...(at.id ? { id: at.id } : {}) }, ask = askSources({ askedIn, sources });
    if (!ask) { void mini.ui.toast("There are no words from these sources to ask about yet. Quote something from them first."); return false; }
    const opened = await openAsk(mini, ask);
    if (!opened.ok) void mini.ui.toastError(opened.message);
    else if (ask.left) void mini.ui.toast(ask.left);
    return opened.ok;
  } finally { asking = false; }
}
