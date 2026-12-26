// "Terms explained" (Labs, `labsTerms`): the terms of the PDF that is open, found once its text is in and only while the switch
// is on. The rules (terms.ts) are fetched with the first PDF they are asked of.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ReadingModel } from "../reading/model";
import type { TermIndex } from "./terms";

export type TermsState = { index: TermIndex } | "looking" | "failed" | null;

const build = async (model: ReadingModel, cancelled: () => boolean) => {
  const { findTerms, indexTerms } = await import("./terms");
  return indexTerms(await findTerms(model, { cancelled }));
};
export const useTerms = (on: boolean, model: ReadingModel | null): TermsState => useIndex(on, model, build);

/** What `find` reads off the open PDF, kept for as long as the PDF is, and nothing while the switch is off. `find` must not change. */
export function useIndex(on: boolean, model: ReadingModel | null, find: (model: ReadingModel, cancelled: () => boolean) => Promise<TermIndex>): TermsState {
  const [got, setGot] = useState<{ model: ReadingModel; index: TermIndex | null } | null>(null);
  const known = useRef(new WeakMap<ReadingModel, TermIndex>());
  useEffect(() => {
    if (!on || !model) { setGot(null); return; }
    const kept = known.current.get(model);
    if (kept) { setGot({ model, index: kept }); return; }
    let stop = false;
    void (async () => {
      const index = await find(model, () => stop);
      known.current.set(model, index);
      if (!stop) setGot({ model, index });
    })().catch(() => { if (!stop) setGot({ model, index: null }); });
    return () => { stop = true; };
  }, [on, model]);
  if (!on || !model) return null;
  return got?.model !== model ? "looking" : got.index ? { index: got.index } : "failed";
}
