// Opens the files a person chose and reads the recipes in them. Paprika's export is a ZIP with one packed file for each recipe; a
// ZIP of Markdown, text, pages or JSON is read too. It happens in the window: nothing is sent anywhere, and nothing a file names is
// fetched.
import type { BroughtFile } from "@mini/bring";
import { decodeText, FileRefusal, readBytes } from "@mini/bring/text";
import { gunzip, isZip, openZip } from "@mini/bring/unzip";
import { nothingRead, RECIPES_MAX, readRecipes, type RecipesRead } from "./recipeFile";

/** Paprika keeps the pictures in the file, so it can be large; a text cannot. */
export const PACKED_MAX = 200 * 1024 * 1024;
export const TEXT_MAX = 10 * 1024 * 1024;
const READABLE = /\.(?:json|html?|md|markdown|txt|paprikarecipe)$/i;
const isGzip = (b: Uint8Array): boolean => b[0] === 0x1f && b[1] === 0x8b;

async function textOf(bytes: Uint8Array): Promise<string> {
  const plain = isGzip(bytes) ? await gunzip(bytes) : bytes;
  // A recipe with its picture in it may be larger than a text by itself.
  if (!isGzip(bytes) && plain.length > TEXT_MAX) throw new FileRefusal("This file is larger than 10 MB.", "too-big");
  return decodeText(plain);
}

export async function openRecipes(files: readonly BroughtFile[]): Promise<RecipesRead> {
  const out = nothingRead();
  for (const { file, path } of files) {
    const bytes = await readBytes(file, PACKED_MAX);
    if (!isZip(bytes)) { readRecipes(out, path, await textOf(bytes)); continue; }
    const readable = openZip(bytes, { total: PACKED_MAX }).entries.filter((e) => READABLE.test(e.path));
    if (!readable.length) throw new FileRefusal("No recipes were found in this ZIP file.", "not-text");
    for (const e of readable) {
      if (out.recipes.length + out.left.length >= RECIPES_MAX) break;
      // One damaged recipe does not keep the others out.
      try { readRecipes(out, e.path, await textOf(await e.bytes())); } catch (err) {
        if (err instanceof FileRefusal && (err.reason === "locked" || err.message.includes("once unpacked"))) throw err;
        out.left.push({ text: e.name, why: "This part of the file is damaged" });
      }
    }
  }
  return out;
}
