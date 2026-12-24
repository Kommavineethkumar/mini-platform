// The files around a list: a CSV by itself or in a ZIP with its photos, and that ZIP made from what is kept. All of it happens in
// this window; the photos are read from this app's own storage and go nowhere but into the file the person saves.
import type { BroughtFile } from "@mini/bring";
import { decodeText, FileRefusal, fileTitle, readBytes, uniqueNames } from "@mini/bring/text";
import { readTableText, tableText } from "@mini/bring/sheet";
import { isZip, openZip, type ZipEntry } from "@mini/bring/unzip";
import { type ZipItem, zipFile } from "@mini/bring/zip";
import { jpegOf, type Picture, readPictures } from "./image";
import { LIST_BYTES, listCsv } from "./listFile";
import { isPhoto, PHOTO_BYTES, URL_MAX } from "./photos";
import type { Thing } from "./thing";

const ZIP_BYTES = 250 * 1024 * 1024;
const PICTURE = /\.(?:jpe?g|png|webp|heic|gif)$/i;

export interface OpenedList { text: string; /** The photos in the ZIP, by the path the list gives them. */ photos: Map<string, ZipEntry> }

export async function openListFile({ file }: BroughtFile): Promise<OpenedList> {
  const bytes = await readBytes(file, ZIP_BYTES);
  if (!isZip(bytes)) {
    if (bytes.length > LIST_BYTES) throw new FileRefusal("This list is larger than 5 MB. Split it, or leave out columns you do not need.", "too-big");
    return { text: await tableText(bytes), photos: new Map() };
  }
  const { entries } = openZip(bytes, { each: 20 * 1024 * 1024, total: ZIP_BYTES });
  if (entries.some((e) => e.path === "xl/workbook.xml")) return { text: await readTableText(file, LIST_BYTES), photos: new Map() };
  if (/\.(?:xlsx|numbers|ods)$/i.test(file.name)) throw new FileRefusal("This is a spreadsheet file. Open it in your spreadsheet, save it as CSV, then import that file.", "not-text");
  const list = entries.filter((e) => /\.(?:csv|tsv)$/i.test(e.name)).sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
  if (!list) throw new FileRefusal("There is no list in this ZIP file. It needs a CSV file with one thing in each row.", "not-text");
  const text = await list.bytes();
  if (text.length > LIST_BYTES) throw new FileRefusal("The list in this file is larger than 5 MB.", "too-big");
  // The list names its photos from the folder it is in.
  const folder = list.path.slice(0, list.path.length - list.name.length);
  return { text: decodeText(text), photos: new Map(entries.filter((e) => PICTURE.test(e.name) && e.path.startsWith(folder)).map((e) => [e.path.slice(folder.length), e])) };
}

/** Whether a JPEG says where it was taken: the mark of a GPS part among what the camera wrote. A false alarm only costs a new drawing. */
export function saysWhere(b: Uint8Array): boolean {
  for (let i = 2; i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda;) {
    const length = ((b[i + 2] ?? 0) << 8) + (b[i + 3] ?? 0), end = Math.min(b.length, i + 2 + length);
    if (b[i + 1] === 0xe1) for (let k = i + 4; k + 1 < end; k++) if ((b[k] === 0x88 && b[k + 1] === 0x25) || (b[k] === 0x25 && b[k + 1] === 0x88)) return true;
    if (length < 2) return true;
    i = end;
  }
  return false;
}

/** A photo from the ZIP as it is kept. One that Belongings saved keeps its very bytes; anything else is drawn again, smaller. */
export async function pictureFrom(entry: ZipEntry): Promise<Picture> {
  const bytes = await entry.bytes(), [made] = (await readPictures([new File([bytes as Uint8Array<ArrayBuffer>], entry.name)], 1)).pictures;
  if (!made) throw new FileRefusal("This picture cannot be opened here.", "damaged");
  if (bytes.length > PHOTO_BYTES || saysWhere(bytes)) return made;
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const photo = `data:image/jpeg;base64,${btoa(text)}`;
  return isPhoto(photo, URL_MAX) ? { photo, thumb: made.thumb } : made;
}

/** One file holds this much; the things after that go into the next. */
const PART_BYTES = 150 * 1024 * 1024;

/** The ZIP of the things from `from` on, and where the next one begins (`next` is past the end when this was the last). */
export async function listZip(things: readonly Thing[], from: number, currency: string, urls: (t: Thing) => Promise<string[]>, max = PART_BYTES): Promise<{ bytes: Uint8Array<ArrayBuffer>; next: number; photos: number }> {
  const items: ZipItem[] = [], names = new Map<string, string[]>(), unique = uniqueNames();
  let size = 0, next = from;
  for (; next < things.length && (next === from || size < max); next++) {
    const t = things[next];
    if (!t) break;
    const files: string[] = [];
    for (const url of await urls(t)) {
      const bytes = jpegOf(url), path = `Photos/${unique(fileTitle(t.name.replaceAll(";", ","), "Photo"))}.jpg`;
      files.push(path);
      items.push([path, bytes]);
      size += bytes.length;
    }
    names.set(t.id, files);
  }
  const csv = listCsv(things.slice(from, next), currency, (t) => names.get(t.id) ?? []);
  return { bytes: zipFile([["Belongings.csv", csv], ...items]), next, photos: items.length };
}
