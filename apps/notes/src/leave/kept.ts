// What this device remembers of how sources leave Notes: the way last chosen, and the citation style, which is the one "Sources in
// this note" uses.
import { mini } from "@mini/sdk";
import type { CiteStyle } from "@mini/sdk/cite";
import { REFS_KEY, markOf, readStored } from "../sources/useReferences";
import { isSourcesAs, type SourcesAs } from "./turn";

export const AS_KEY = "sourcesOut";

export interface Kept { as: SourcesAs; style: CiteStyle; wrote: (line: string) => boolean }
/** What this device remembers. Footnotes, in APA, until the person chooses. */
export async function readKept(): Promise<Kept> {
  const read = async (key: string): Promise<unknown> => { try { return await mini.kv.get(key); } catch { return undefined; } };
  const [as, refs] = await Promise.all([read(AS_KEY), read(REFS_KEY)]), { style, wrote } = readStored(refs), marks = new Set(wrote);
  return { as: isSourcesAs(as) ? as : "footnotes", style: style === "bibtex" ? "apa" : style, wrote: (line) => marks.has(markOf(line)) };
}
export const keepAs = (as: SourcesAs): void => { void (async () => { await mini.kv.set(AS_KEY, as); })().catch(() => { /* it holds while this is open */ }); };
export const keepStyle = (style: CiteStyle): void => {
  void (async () => { await mini.kv.set(REFS_KEY, { ...readStored(await mini.kv.get(REFS_KEY)), style }); })().catch(() => { /* it holds while this is open */ });
};
