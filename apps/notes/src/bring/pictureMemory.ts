// What is remembered about pictures that came along, in this workspace's own storage: which kept picture has which bytes, so the
// same import made again shows the ones that are there and does not fill the folder with copies; and which mark a note was
// added with, as a note with its pictures' lines in it no longer has the words the export has. No words, only marks and paths.
import { mini } from "@mini/sdk";
import { MARK, count } from "./model";

/** Together within the 1 MB one stored value may be. */
const KEY = "bring:pictures", PICTURES = 1_500, NOTES = 8_000;

export interface PictureMemory {
  /** The last import that had pictures, and how many of them are in the folder. */
  last: { import: string; pictures: number } | null;
  /** By a sum of its bytes: where it was kept. */
  kept: Map<string, string>;
  addedAs: Map<string, string>;
}

const pairs = (v: unknown, good: (key: string, value: string) => boolean): Map<string, string> =>
  new Map((Array.isArray(v) ? v : []).filter((p): p is [string, string] => Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "string" && good(p[0], p[1])));

/** Empty when there is nothing, or it cannot be read: the worst that comes of it is a second copy. */
export async function readMemory(workspace: string | undefined): Promise<PictureMemory> {
  let v: Record<string, unknown> = {};
  try { const got = await mini.kv.get(KEY, workspace); if (typeof got === "object" && got !== null) v = got as Record<string, unknown>; } catch { /* as if there were none */ }
  const last = v.last as { import?: unknown; pictures?: unknown } | undefined;
  return {
    last: typeof last?.import === "string" && typeof last.pictures === "number" ? { import: last.import, pictures: last.pictures } : null,
    kept: pairs(v.kept, (_, path) => /^Pictures\/[^/]+$/.test(path)),
    addedAs: pairs(v.addedAs, (a, b) => MARK.test(a) && MARK.test(b)),
  };
}

export async function writeMemory(m: PictureMemory, workspace: string | undefined): Promise<void> {
  try { await mini.kv.set(KEY, { last: m.last, kept: [...m.kept].slice(-PICTURES), addedAs: [...m.addedAs].slice(-NOTES) }, workspace); } catch { /* a second import may keep a copy */ }
}

/** After an import was taken back: its pictures stay, as Files has no way to remove only what one import kept. */
export async function picturesStay(id: string, workspace: string | undefined): Promise<string> {
  const { last } = await readMemory(workspace);
  return last?.import !== id || !last.pictures ? "" : last.pictures === 1 ? " The picture stays in your Pictures folder." : ` The ${count(last.pictures, "picture")} stay in your Pictures folder.`;
}
