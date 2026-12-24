// The details of a PDF for its reference, as the Reader keeps them: what it found in the file (find.ts) and what the person wrote
// instead. By workspace and path, beside the excerpts of Study, in the Reader's own storage on this device. A file that was
// renamed takes the person's own along (home/useHome.ts says when), and its old path leads to the new one, so a note that names
// the old one still gets them. One action reads this, for Notes acting for the person and nobody else (worker.ts). Pure but for
// the storage passed in.
import { parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";
import type { PlacesKv } from "../place";

export const CITE_PREFIX = "mini.reader.cite.v1:";
export const citeKeyOf = (workspace: string, path: string): string => `${CITE_PREFIX}${encodeURIComponent(workspace)}:${encodeURIComponent(path)}`;
/** The style a person last chose. */
export const STYLE_KEY = "mini.reader.citeStyle.v1";

export interface KeptCite {
  found?: CiteDetails;
  /** What the person wrote. It stands for the whole: a part they emptied stays empty. */
  own?: CiteDetails;
  /** The path the file has now. */
  to?: string;
}

const some = (d: CiteDetails): boolean => Object.keys(d).length > 0;
export function readCite(raw: unknown): KeptCite {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (r.v !== 1) return {};
  const found = parseCiteDetails(r.found), own = parseCiteDetails(r.own);
  return { ...(some(found) ? { found } : {}), ...(some(own) ? { own } : {}), ...(typeof r.to === "string" && r.to && r.to.length <= 900 ? { to: r.to } : {}) };
}
/** The details to cite with: the person's own, else what was found. */
export const citedAs = (k: KeptCite): CiteDetails | null => k.own ?? k.found ?? null;
/** Whether what was found says more than the title, which every source line has already. */
export const saysMore = (d: CiteDetails): boolean => Object.keys(d).some((k) => k !== "title");

type Kv = PlacesKv & { delete?(key: string, expectedWorkspace?: string): Promise<void> };

/** Change what is kept for a PDF on top of what is stored now. Nothing is written when nothing changed. */
export async function updateCite(kv: Kv, workspace: string, path: string, change: (k: KeptCite) => KeptCite): Promise<KeptCite> {
  const key = citeKeyOf(workspace, path);
  for (let attempt = 0; attempt < 5; attempt++) {
    const raw = await kv.get(key, workspace), was = readCite(raw), next = change(was);
    if (JSON.stringify(next) === JSON.stringify(was)) return was;
    const swapped = kv.compareExchange ? await kv.compareExchange(key, raw ?? undefined, { v: 1, ...next }, workspace) : undefined;
    if (swapped === true) return next;
    if (swapped === undefined) { await kv.set(key, { v: 1, ...next }, workspace); return next; }
  }
  throw new Error("Another Reader pane kept changing these details. Try again.");
}
export const loadCite = async (kv: Kv, workspace: string, path: string): Promise<KeptCite> => readCite(await kv.get(citeKeyOf(workspace, path), workspace));

/** The file at `from` is at `to` now: the person's own details go with it, unless they wrote some there already. */
export async function moveCite(kv: Kv, workspace: string, from: string, to: string): Promise<{ undo(): Promise<void> }> {
  const was = await loadCite(kv, workspace, from);
  let came = false;
  if (was.own) await updateCite(kv, workspace, to, (k) => { came = !k.own; return came ? { ...k, own: was.own } : k; });
  await updateCite(kv, workspace, from, () => ({ to }));
  return {
    undo: async () => {
      await updateCite(kv, workspace, from, () => was);
      const theirs = JSON.stringify(was.own);
      if (came) await updateCite(kv, workspace, to, (k) => { const { own, ...rest } = k; return JSON.stringify(own) === theirs ? rest : k; });
    },
  };
}

/** The details kept for the PDF that is, or was, at `path`. `get` reads one storage key. */
export async function detailsAt(get: (key: string) => Promise<unknown>, workspace: string, path: string): Promise<CiteDetails | null> {
  for (let at = path, hop = 0; hop < 6; hop++) {
    const k = readCite(await get(citeKeyOf(workspace, at))), d = citedAs(k);
    if (d || !k.to) return d;
    at = k.to;
  }
  return null;
}
