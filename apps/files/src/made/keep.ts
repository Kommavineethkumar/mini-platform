// Files other apps make and later bring up to date (`files.made.keep.v1`, `files.made.look.v1`): a PNG picture, or slides as a
// PowerPoint file. Which kinds, how large, what a name may hold, and how a file is known again. Pure: no imports of the SDK.
import { contentHash, formatBytes } from "../core";
import { bytesOf, firstBytes, MAX_PICTURE_BYTES, pictureName, PICTURES_FOLDER, pictureTypeOf } from "../pictures/keep";

export type MadeType = "image/png" | "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** `folder`: where a new one goes, by the same names Tidy uses. `word`: what a person calls it. */
const KINDS: Record<MadeType, { word: string; extension: string; folder: string }> = {
  "image/png": { word: "PNG picture", extension: "png", folder: PICTURES_FOLDER },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { word: "PowerPoint file", extension: "pptx", folder: "Presentations" },
};
/** The host reads and writes at most this much of one file. */
export const MAX_MADE_BYTES = MAX_PICTURE_BYTES;
export const TOO_LARGE = `This file is larger than ${formatBytes(MAX_MADE_BYTES)}, the most Files can keep.`;

export const isMadeType = (type: unknown): type is MadeType => typeof type === "string" && Object.hasOwn(KINDS, type);
export const madeKind = (type: MadeType) => KINDS[type];
/** The kind a path's ending says, for a file that is to be looked at or replaced. Nothing else is touched. */
export const madeTypeOf = (path: string): MadeType | null =>
  (Object.keys(KINDS) as MadeType[]).find((type) => path.toLowerCase().endsWith(`.${KINDS[type].extension}`)) ?? null;

/** A name as pictures get one, with the ending of its kind. */
export function madeName(name: string, type: MadeType): string {
  if (type === "image/png") return pictureName(name, type);
  const stem = pictureName(name.replace(/\.(pptx?|pptm|potx|ppsx)$/i, ""), "image/png").slice(0, -".png".length);
  return `${stem === "Picture" && !/picture/i.test(name) ? "Slides" : stem}.${KINDS[type].extension}`;
}

/** Bytes `from`…`from + count` of base64 text. Null when that part is not plain base64. */
function bytesAt(data: string, from: number, count: number): number[] | null {
  const skip = from % 3, start = ((from - skip) / 3) * 4;
  return firstBytes(data.slice(start, start + Math.ceil((skip + count) / 3) * 4), skip + count)?.slice(skip) ?? null;
}
const u16 = (b: readonly number[], at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u32 = (b: readonly number[], at: number): number => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;
/** A deck's list of its parts is far shorter than this. */
const MAX_LIST = 1024 * 1024;

/**
 * The names of a zip's parts, read from the list at its end, so nothing is unpacked. Null when this is no whole zip: the first
 * bytes, the end and the list have to agree. A comment after the end is not looked for, as a file Mini made has none.
 */
export function zipNames(data: string): string[] | null {
  const size = bytesOf(data), head = firstBytes(data, 4), end = size > 22 ? bytesAt(data, size - 22, 22) : null;
  if (!head || !end || u32(head, 0) !== 0x04034b50 || u32(end, 0) !== 0x06054b50) return null;
  const count = u16(end, 10), length = u32(end, 12), from = u32(end, 16);
  if (length > MAX_LIST || from + length !== size - 22) return null;
  const list = bytesAt(data, from, length), names: string[] = [];
  if (!list || list.length !== length) return null;
  for (let at = 0; at < length;) {
    if (u32(list, at) !== 0x02014b50) return null;
    const name = u16(list, at + 28), next = at + 46 + name + u16(list, at + 30) + u16(list, at + 32);
    if (next > length) return null;
    names.push(String.fromCharCode(...list.slice(at + 46, at + 46 + name)));
    at = next;
  }
  return names.length === count ? names : null;
}

/** Why this is not the kind it says it is, in words, or null when it is. The bytes are asked, never the name. */
export function notThatKind(data: string, type: MadeType): string | null {
  const no = `This is not a ${KINDS[type].word}, so it was not kept.`;
  if (type === "image/png") return pictureTypeOf(firstBytes(data, 16)) === "image/png" ? null : no;
  const names = zipNames(data);
  return names?.includes("[Content_Types].xml") && names.includes("ppt/presentation.xml") && !names.some((n) => /vbaProject\.bin$/i.test(n)) ? null : no;
}

/**
 * How a file is known again another day: its size and a hash of all its bytes (as base64, the way the host hands them over).
 * The size stands in front so that most changes are seen without reading the file.
 */
export const madeRevision = (data: string): string => `${bytesOf(data)}-${contentHash(data)}`;
export const isMadeRevision = (v: unknown): v is string => typeof v === "string" && /^\d{1,9}-[0-9a-f]{16}$/.test(v);
export const revisionBytes = (revision: string): number => Number(revision.split("-")[0]);
