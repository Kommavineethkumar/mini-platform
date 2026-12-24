// "See what a reference points to" (Labs, `labsReferences`): what the references of the open PDF point to, found once its text is
// in and only while the switch is on, and one index over these and the PDF's own terms, so the page has one card at a time.
import { useMemo } from "preact/hooks";
import type { ReadingModel } from "../reading/model";
import type { TermIndex } from "./terms";
import { useIndex, type TermsState } from "./useTerms";

const build = async (model: ReadingModel, cancelled: () => boolean) => {
  const { findReferences, indexReferences } = await import("./references");
  return indexReferences(await findReferences(model, { cancelled }));
};
export const useReferences = (on: boolean, model: ReadingModel | null): TermsState => useIndex(on, model, build);

const indexOf = (s: TermsState): TermIndex | null => (s && typeof s === "object" ? s.index : null);

/** What the pages and the reading view mark and explain: terms, references, both as one, or nothing. */
export function useCardIndex(terms: TermsState, references: TermsState): TermIndex | null {
  const a = indexOf(terms), b = indexOf(references);
  return useMemo(() => (a && b?.with ? b.with(a) : a ?? b), [a, b]);
}
