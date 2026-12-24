// Go through photos (Labs): which files of a folder count as photos, and which only belong to one: the raw version a camera writes
// beside it, the short clip of a live photo, the notes a photo program keeps. Those go wherever their photo goes. Pure.
import { splitEnding } from "../pick/names";

export type PhotoKind = "photo" | "video" | "raw";
export interface FileNow { path: string; name: string; size: number; mtime: number }
export interface Photo extends FileNow { kind: PhotoKind; /** Files that belong to it and are never shown on their own. */ with: FileNow[] }
export interface Listed { path: string; name: string; kind: string; size: number; mtime?: number | null; hidden?: boolean; blocked?: boolean }

const PICTURE = /^\.(jpe?g|jfif|png|webp|hei[cf]|avif|bmp|gif)$/i, VIDEO = /^\.(mp4|mov|m4v|webm|avi|mkv|3gp)$/i;
const RAW = /^\.(dng|cr2|cr3|nef|arw|orf|rw2|raf|pef|srw)$/i, NOTES = /^\.(xmp|aae|thm)$/i;

/** The photos and videos of a folder's own rows, by name. */
export function photosOf(entries: readonly Listed[]): Photo[] {
  const byStem = new Map<string, { lead: Photo[]; video: FileNow[]; raw: FileNow[]; notes: FileNow[] }>();
  for (const entry of entries) {
    if (entry.kind !== "file" || entry.hidden || entry.blocked) continue;
    const [stem, ending] = splitEnding(entry.name, "file"), file: FileNow = { path: entry.path, name: entry.name, size: entry.size, mtime: entry.mtime ?? 0 };
    const as = PICTURE.test(ending) ? "lead" : VIDEO.test(ending) ? "video" : RAW.test(ending) ? "raw" : NOTES.test(ending) ? "notes" : undefined;
    if (!as) continue;
    const key = stem.normalize("NFC").toLowerCase(), set = byStem.get(key) ?? { lead: [], video: [], raw: [], notes: [] };
    byStem.set(key, set);
    if (as === "lead") set.lead.push({ ...file, kind: "photo", with: [] }); else set[as].push(file);
  }
  const all: Photo[] = [];
  for (const { lead, video, raw, notes } of byStem.values()) {
    const [first] = lead;
    if (first) first.with.push(...raw, ...video, ...notes);
    else {
      // Notes with nothing beside them are no photo and are left alone.
      const own = [...raw.map((file): Photo => ({ ...file, kind: "raw", with: [] })), ...video.map((file): Photo => ({ ...file, kind: "video", with: [] }))];
      own[0]?.with.push(...notes);
      lead.push(...own);
    }
    all.push(...lead);
  }
  return all.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/** A folder says so by itself from this many photos on. */
export const MANY = 12;
/** How many photos a folder holds when it is one of photos, else 0: a project with a few pictures in it is not. */
export function photosHere(entries: readonly Listed[]): number {
  const photos = photosOf(entries), files = entries.filter((entry) => entry.kind === "file" && !entry.hidden).length;
  const held = photos.reduce((n, photo) => n + 1 + photo.with.length, 0);
  return photos.some((photo) => photo.kind === "photo") && photos.length > 2 && held * 2 >= files ? photos.length : 0;
}
export const bytesOfPhoto = (photo: Photo): number => photo.with.reduce((sum, file) => sum + file.size, photo.size);
