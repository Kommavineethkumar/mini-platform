// What Mini's Records window in a made app says (recordsPanel.ts), and the buttons that open it and Reports, in the app's language.
// How a text gets in: say.ts. What its two screens about many records and "Print or save" say is in manyWords.ts.
import { MANY } from "./manyWords";
import { type Said, type SaidList, saidIn, textsOf } from "./say";

export const WAY: SaidList = { english: textsOf(``), said: {} };
export const RECORDS: SaidList = { english: textsOf(``), said: {} };

/** The words of the two buttons. */
export const waySaid = (code: string): Said | null => saidIn(WAY, code);
/** The words of the window and all its screens. */
export const recordsSaid = (code: string): Said | null => {
  const own = saidIn(RECORDS, code), many = saidIn(MANY, code);
  return own && many && { words: { ...many.words, ...own.words }, errors: own.errors };
};
