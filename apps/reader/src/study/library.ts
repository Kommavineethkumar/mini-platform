// All your excerpts (Labs, `labsStudy`): what the Study panel lists under All PDFs. Each PDF's excerpts are kept under their own
// key, by workspace and path (model.ts `studyKey`), so this reads every key of the workspace the person is in and no other. The
// rules for reading one are model.ts's; a key that names no PDF of this workspace is left out. Pure but for the storage passed in.
import { basename, requirePdfPath } from "../policy";
import { STUDY_PREFIX, byReading, readStudy, readStudyTitle, type Excerpt } from "./model";

/** One PDF's excerpts, in reading order. */
export interface PdfExcerpts { path: string; title: string; excerpts: Excerpt[] }

/** The PDF a storage key belongs to, or null when it is another workspace's or not a PDF the Reader opens. */
export function pathOfKey(key: string, workspace: string): string | null {
  const mine = `${STUDY_PREFIX}${encodeURIComponent(workspace)}:`;
  if (!key.startsWith(mine)) return null;
  try {
    const path = decodeURIComponent(key.slice(mine.length));
    return requirePdfPath(path) === path ? path : null;
  } catch { return null; }
}

/** What to call a PDF: the title kept with its excerpts, else its file name. */
const nameOf = (path: string, title: string): string => title || basename(path).replace(/\.pdf$/i, "");

/** One PDF's stored study, or null when it holds no excerpt. */
export function studyFrom(path: string, stored: unknown): PdfExcerpts | null {
  const { excerpts } = readStudy(stored);
  return excerpts.length ? { path, title: nameOf(path, readStudyTitle(stored)), excerpts: [...excerpts].sort(byReading) } : null;
}

interface Store {
  getPrefix?<T>(prefix?: string, limit?: number, workspace?: string): Promise<{ key: string; value: T }[]>;
  list?(prefix?: string, workspace?: string): Promise<string[]>;
  get<T>(key: string, workspace?: string): Promise<T | undefined>;
}
/** PDFs read at most: far more than anyone studies, and a bound on what one press reads. */
export const MAX_STUDIES = 500;

async function entries(kv: Store, prefix: string, workspace: string): Promise<{ key: string; value: unknown }[]> {
  if (kv.getPrefix) {
    try { return await kv.getPrefix<unknown>(prefix, MAX_STUDIES, workspace); } catch (e) { if (!kv.list || !/operation|unknown capability/i.test(String((e as Error)?.message))) throw e; }
  }
  const keys = kv.list ? (await kv.list(prefix, workspace)).slice(0, MAX_STUDIES) : [];
  return Promise.all(keys.map(async (key) => ({ key, value: await kv.get<unknown>(key, workspace) })));
}

/** Every PDF of `workspace` with excerpts, the one excerpted from last first. */
export async function loadStudies(kv: Store, workspace: string): Promise<PdfExcerpts[]> {
  const rows = await entries(kv, `${STUDY_PREFIX}${encodeURIComponent(workspace)}:`, workspace);
  const out: PdfExcerpts[] = [];
  for (const { key, value } of rows) {
    const path = pathOfKey(key, workspace), study = path ? studyFrom(path, value) : null;
    if (study) out.push(study);
  }
  return newestFirst(out);
}

const latest = (d: PdfExcerpts): number => {
  let n = 0;
  for (let i = 0; i < d.excerpts.length; i++) {
    const at = d.excerpts[i]!.at;
    if (at > n) n = at;
  }
  return n;
};
const newestFirst = (list: PdfExcerpts[]): PdfExcerpts[] => {
  if (list.length < 2) return list;
  const keyed = list.map((d) => ({ d, at: latest(d) }));
  keyed.sort((a, b) => b.at - a.at || a.d.title.localeCompare(b.d.title));
  for (let i = 0; i < keyed.length; i++) list[i] = keyed[i]!.d;
  return list;
};

/** The list with the open PDF's excerpts as they are on screen now, which storage may be a moment behind. */
export function withOpen(list: readonly PdfExcerpts[], open: PdfExcerpts | null): PdfExcerpts[] {
  if (!open) return [...list];
  const others = list.filter((d) => d.path !== open.path);
  return newestFirst(open.excerpts.length ? [...others, { ...open, excerpts: [...open.excerpts].sort(byReading) }] : others);
}

const NON_ASCII = /[^\x00-\x7f]/;
const foldStudyText = (s: string): string =>
  NON_ASCII.test(s) ? s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase() : s.toLowerCase();

/** The excerpts whose words, own words or PDF hold every word of `query`, and only the PDFs left with one. */
export function searchStudies(list: readonly PdfExcerpts[], query: string): PdfExcerpts[] {
  const words = foldStudyText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  const out: PdfExcerpts[] = [];
  for (let i = 0; i < list.length; i++) {
    const d = list[i]!;
    const titleFolded = foldStudyText(d.title);
    const missingFromTitle: string[] = [];
    for (let w = 0; w < words.length; w++) {
      if (!titleFolded.includes(words[w]!)) missingFromTitle.push(words[w]!);
    }
    if (!missingFromTitle.length) {
      if (d.excerpts.length > 0) out.push({ ...d, excerpts: [...d.excerpts] });
      continue;
    }
    const matched: Excerpt[] = [];
    for (let j = 0; j < d.excerpts.length; j++) {
      const e = d.excerpts[j]!;
      const hay = foldStudyText(`${e.quote} ${e.note} `) + titleFolded;
      let ok = true;
      for (let w = 0; w < missingFromTitle.length; w++) {
        if (!hay.includes(missingFromTitle[w]!)) { ok = false; break; }
      }
      if (ok) matched.push(e);
    }
    if (matched.length > 0) out.push({ ...d, excerpts: matched });
  }
  return out;
}

/** One excerpt among all PDFs. */
export const pickKey = (path: string, id: string): string => `${path}\n${id}`;
/** The picked excerpts, by PDF. */
export const pickedFrom = (list: readonly PdfExcerpts[], picked: ReadonlySet<string>): PdfExcerpts[] =>
  list.map((d) => ({ ...d, excerpts: d.excerpts.filter((e) => picked.has(pickKey(d.path, e.id))) })).filter((d) => d.excerpts.length > 0);
