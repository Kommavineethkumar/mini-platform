// Pictures other apps keep in the workspace (`files.picture.keep.v1`) and read back (`files.picture.read.v1`): which kinds,
// how large, what a name may hold. Pure: no imports of the SDK, so it is tested without a host.

/** Where kept pictures go: one folder at the top of the workspace, made the first time. */
export const PICTURES_FOLDER = "Pictures";
/** The host reads and writes at most this much of one file. */
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

export type PictureType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
const KINDS: Record<PictureType, { word: string; extension: string; also?: RegExp }> = {
  "image/png": { word: "PNG", extension: "png" },
  "image/jpeg": { word: "JPEG", extension: "jpg", also: /\.(jpg|jpeg|jfif)$/i },
  "image/webp": { word: "WebP", extension: "webp" },
  "image/gif": { word: "GIF", extension: "gif" },
};
export const isPictureType = (type: unknown): type is PictureType => typeof type === "string" && Object.hasOwn(KINDS, type);
export const kindWord = (type: PictureType): string => KINDS[type].word;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** The first bytes of base64 text (a worker has no `atob`). Null when that part is not plain base64. */
export function firstBytes(data: string, count: number): number[] | null {
  const out: number[] = [];
  for (let at = 0; at + 4 <= data.length && out.length < count; at += 4) {
    const four = [...data.slice(at, at + 4).replace(/=+$/, "")].map((c) => ALPHABET.indexOf(c));
    if (four.length < 2 || four.includes(-1)) return null;
    const [a, b, c, d] = four as [number, number, number?, number?];
    out.push((a << 2) | (b >> 4));
    if (c !== undefined) out.push(((b & 15) << 4) | (c >> 2));
    if (c !== undefined && d !== undefined) out.push(((c & 3) << 6) | d);
  }
  return out.slice(0, count);
}

/** How many bytes base64 text holds. The rest of it is checked by the host, which writes nothing when any of it is damaged. */
export const bytesOf = (data: string): number => (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);

/** What a file's first bytes say it is. Never its name, which can say anything. */
export function pictureTypeOf(head: readonly number[] | null): PictureType | null {
  if (!head) return null;
  const text = String.fromCharCode(...head);
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  return null;
}

// Control characters, the invisible ones that turn text around, and what one of the three systems refuses in a file name.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this takes out.
export const NOT_IN_NAMES = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff<>:"|?*\\/]+/g;
export const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const MAX_STEM = 100;

/** A file name made from whatever a page or an app called the picture, always ending in the right extension for its kind. */
export function pictureName(name: string, type: PictureType, title = ""): string {
  const { extension, also } = KINDS[type];
  for (const words of [name, title, "Picture"]) {
    let stem = words.normalize("NFC").replace(NOT_IN_NAMES, " ").replace(/\s+/g, " ").trim();
    const ending = also ?? new RegExp(`\\.${extension}$`, "i");
    // A name that says another kind of picture ("chart.png" that holds a JPEG) gets the true one in its place.
    stem = ending.test(stem) ? stem.replace(ending, "") : stem.replace(/\.(png|jpe?g|jfif|webp|gif|avif|bmp|svg)$/i, "");
    stem = [...stem.replace(/^[.\s]+/, "")].slice(0, MAX_STEM).join("").replace(/[.\s]+$/, "");
    if (stem) return `${WINDOWS_DEVICE.test(stem) ? `${stem} picture` : stem}.${extension}`;
  }
  return `Picture.${extension}`;
}

/** Where a picture came from, as the caller says it. Null when it is not shaped like that. */
export function pictureSource(source: unknown): { title: string } | null {
  if (source === undefined || source === null) return { title: "" };
  if (typeof source !== "object" || Array.isArray(source)) return null;
  const { url, title } = source as { url?: unknown; title?: unknown };
  if ((url !== undefined && typeof url !== "string") || (title !== undefined && typeof title !== "string")) return null;
  return { title: (title ?? "").slice(0, 500) };
}
