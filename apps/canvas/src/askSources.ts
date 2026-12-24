// "Ask the Agent about this" for a selection that came from somewhere (docs/design/cross-app-flow.md, "Ask about these sources"): the
// shapes' own words as one attachment, and each page, PDF and note they came from as another with the words kept from it. The Agent
// answers from those alone, and its answer can be put on the board. A selection with no source goes as it always did
// (boardWords.ts `agentParams`). Pure; App.tsx reads the board and opens the Agent. A PDF's path goes to the person's own Agent, on
// their press; nothing here writes to the board.
import { askSources } from "@mini/sdk";
import { agentParams, type BoardWords } from "./boardWords";

/** The Agent's view params for these words, and what was left out, in words for the person ("" when nothing was). */
export function askParams(w: BoardWords, board: string): { params: Record<string, unknown>; left: string } {
  const ask = w.sources.length ? askSources({
    askedIn: { app: "canvas", title: board },
    own: { title: `Canvas · ${w.title}`, text: w.markdown || w.title },
    sources: w.sources.map(({ source, words }) => ({ from: source, quotes: [{ text: words, ...(source.kind === "document" && source.page ? { page: source.page } : {}) }] })),
  }) : null;
  return ask ? { params: ask.params, left: ask.left } : { params: agentParams(w), left: "" };
}
