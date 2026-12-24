// Where a PDF opened from the person's computer was left. Such a file has no path in the workspace, so the library has no
// line for it and each opening began at page one again. It is known here by a fingerprint of its bytes: the same file is
// found again under any name and in any folder, and a changed one starts fresh.
//
// Kept in the Reader's own storage on this device, per workspace (storage.kv): a fingerprint, a page and how it was turned.
// Never the file's name, its title or its words, so nothing here says what was read, and no action or widget lists it.
// Best effort: when storage refuses, the PDF opens at its first page as before.
import { cleanRotation, type Rotation } from "./core";

export interface FilePlace { page: number; pages: number; rotation: Rotation }
interface Kept extends FilePlace { id: string; at: number }

/** The slice of the SDK's `mini.kv` used here. */
export interface PlaceKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}

export const fileKey = (workspace: string): string => `mini.reader.files.v1:${encodeURIComponent(workspace)}`;
/** Files remembered per workspace; the ones left longest ago go first. */
export const MAX_FILES = 100;
/** Opening never waits longer than this for the kept page. */
export const FILE_READ_MS = 800;
const TRIES = 5;

const isPage = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;

/** A stored list read back defensively: malformed lines are dropped, the newest of each file kept, newest first. */
export function readFiles(raw: unknown): Kept[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter((e): e is Kept => {
    const k = e as Partial<Kept> | null;
    return !!k && typeof k.id === "string" && /^[0-9a-f]{32}$/.test(k.id) && isPage(k.page) && isPage(k.pages) && k.page <= k.pages && typeof k.at === "number" && Number.isFinite(k.at);
  }).sort((a, b) => b.at - a.at)
    .filter((k) => !seen.has(k.id) && !!seen.add(k.id))
    .slice(0, MAX_FILES)
    .map(({ id, page, pages, rotation, at }) => ({ id, page, pages, rotation: cleanRotation(rotation), at }));
}

/** The file by its bytes, or "" where this browser cannot say. */
export async function fingerprint(bytes: Uint8Array): Promise<string> {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
    return Array.from(digest.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return ""; }
}

/** One opened file's place, in the workspace it was opened in. */
export class FilePlaces {
  private writes: Promise<void> = Promise.resolve();
  constructor(private kv: PlaceKv | null, private workspace: string, private id: Promise<string>, private now: () => number = Date.now) {}

  /** Where this file was left, when it still has as many pages; null for a new file, a refusal or an answer that is late. */
  async read(pages: number): Promise<FilePlace | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), FILE_READ_MS); });
    const found = (async () => {
      const id = await this.id;
      if (!this.kv || !id) return null;
      const kept = readFiles(await this.kv.get(fileKey(this.workspace), this.workspace)).find((k) => k.id === id);
      return kept?.pages === pages ? kept : null;
    })().catch(() => null);
    try { return await Promise.race([found, late]); } finally { clearTimeout(timer); }
  }

  /** Remember where it is now. A file on its first page and upright has nothing to come back to, so its line goes. */
  save(place: FilePlace): Promise<void> {
    this.writes = this.writes.then(async () => {
      const kv = this.kv, id = await this.id;
      if (!kv || !id) return;
      const key = fileKey(this.workspace);
      for (let i = 0; i < TRIES; i++) {
        const cur = await kv.get(key, this.workspace), rest = readFiles(cur).filter((k) => k.id !== id);
        const start = place.page === 1 && place.rotation === 0;
        if (start && rest.length === readFiles(cur).length) return;
        const next = start ? rest : readFiles([{ ...place, id, at: this.now() }, ...rest]);
        const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, this.workspace) : undefined;
        if (swapped === undefined) { await kv.set(key, next, this.workspace); return; }
        if (swapped) return;
      }
    }).catch(() => { /* the place is a convenience: reading goes on */ });
    return this.writes;
  }
}

/** What a file inside the workspace folder is known by in that storage, without its name. */
export const pathId = (path: string): Promise<string> => fingerprint(new TextEncoder().encode(`path:${path}`));
