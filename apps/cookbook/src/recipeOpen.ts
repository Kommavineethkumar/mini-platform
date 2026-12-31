// Opens the files a person chose and reads the recipes in them. Paprika's export is a ZIP with one packed file for each recipe; a
// ZIP of Markdown, text, pages or JSON is read too. It happens in the window: nothing is sent anywhere, and nothing a file names is
// fetched.
import type { BroughtFile } from "@mini/bring";
import { decodeText, FileRefusal, readBytes } from "@mini/bring/text";
import { gunzip, isZip, openZip, type ZipEntry } from "@mini/bring/unzip";
import { BESIDE, nothingRead, type Recipe, RECIPES_MAX, readRecipes, type RecipesRead } from "./recipeFile";

/** Paprika keeps the pictures in the file, so it can be large; a text cannot. */
export const PACKED_MAX = 200 * 1024 * 1024;
export const TEXT_MAX = 10 * 1024 * 1024;
const READABLE = /\.(?:json|html?|md|markdown|txt|paprikarecipe)$/i;
const isGzip = (b: Uint8Array): boolean => b[0] === 0x1f && b[1] === 0x8b;

/** The bytes of a `data:` address, or null when they are none. */
function blobOf(url: string): Blob | null {
  try { return new Blob([Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0))]); } catch { return null; }
}

async function textOf(bytes: Uint8Array): Promise<string> {
  const plain = isGzip(bytes) ? await gunzip(bytes) : bytes;
  // A recipe with its picture in it may be larger than a text by itself.
  if (!isGzip(bytes) && plain.length > TEXT_MAX) throw new FileRefusal("This file is larger than 10 MB.", "too-big");
  return decodeText(plain);
}

/** The recipes of the files, with the photos that came in them. */
export interface Opened extends Omit<RecipesRead, "photos"> { photos: Map<Recipe, () => Promise<Blob>> }

const PICTURE = /\.(?:jpe?g|png|webp|gif|heic|avif)$/i;
/** The path a recipe gives, from the folder it is in: "Photos/dal.jpg", "../a.png". */
function pathFrom(folder: string, path: string): string {
  const out: string[] = [];
  for (const part of `${folder}${path}`.split("/")) if (part === "..") out.pop(); else if (part && part !== ".") out.push(part);
  return out.join("/");
}
/** The picture of a recipe among the others of its ZIP. Mealie has it in a folder beside the recipe, in more than one size. */
function pictureAt(at: string, recipe: string, pictures: ReadonlyMap<string, ZipEntry>): ZipEntry | undefined {
  const folder = recipe.slice(0, recipe.lastIndexOf("/") + 1);
  if (!at.startsWith(BESIDE)) return pictures.get(pathFrom(folder, at)) ?? pictures.get(pathFrom("", at));
  const near = [...pictures.values()].filter((e) => e.path.startsWith(`${folder}images/`) || e.path.startsWith(`${folder}image/`) || (folder !== "" && e.path.startsWith(folder) && !e.path.slice(folder.length).includes("/")));
  return near.find((e) => /\/original\.[a-z]+$/i.test(e.path)) ?? near.find((e) => !/\/(?:min|tiny)-/i.test(e.path)) ?? near[0];
}

export async function openRecipes(files: readonly BroughtFile[]): Promise<Opened> {
  const out = nothingRead(), photos: Opened["photos"] = new Map();
  /** What was read of one file: its photos are found while it is known where they are. A text of many megabytes is not held on to. */
  const settle = (path: string, pictures: ReadonlyMap<string, ZipEntry> = new Map()): void => {
    for (const [recipe, at] of out.photos) {
      if (at.startsWith("data:")) { const blob = blobOf(at); if (blob) photos.set(recipe, async () => blob); else out.pictures = true; continue; }
      const entry = pictureAt(at, path, pictures);
      if (entry) photos.set(recipe, async () => new Blob([(await entry.bytes()) as Uint8Array<ArrayBuffer>])); else out.pictures = true;
    }
    out.photos.clear();
  };
  for (const { file, path } of files) {
    const bytes = await readBytes(file, PACKED_MAX);
    if (!isZip(bytes)) { readRecipes(out, path, await textOf(bytes)); settle(path); continue; }
    const { entries } = openZip(bytes, { total: PACKED_MAX }), readable = entries.filter((e) => READABLE.test(e.path)), pictures = new Map(entries.filter((e) => PICTURE.test(e.path)).map((e) => [e.path, e]));
    if (!readable.length) throw new FileRefusal("No recipes were found in this ZIP file.", "not-text");
    for (const e of readable) {
      if (out.recipes.length + out.left.length >= RECIPES_MAX) break;
      // One damaged recipe does not keep the others out.
      try { readRecipes(out, e.path, await textOf(await e.bytes())); settle(e.path, pictures); } catch (err) {
        if (err instanceof FileRefusal && (err.reason === "locked" || err.message.includes("once unpacked"))) throw err;
        out.left.push({ text: e.name, why: "This part of the file is damaged" });
      }
    }
  }
  return { ...out, photos };
}
