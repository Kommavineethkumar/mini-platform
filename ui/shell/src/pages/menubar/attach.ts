// Turns what the person copied or added into something the menu bar's box can send: a picture is drawn no larger than a model looks at
// and made light enough to travel (state/glanceFiles.ts has the limits); text becomes a small text file, and so do the words of a PDF
// or an Office file. Nothing is read until the person pastes, drops, picks or presses the button.
import type { FileWords } from "@mini/filetext";
import { base64Of, GLANCE_FILES_MAX, GLANCE_IMAGE_BYTES, GLANCE_NAME_MAX, GLANCE_TEXT_FILE_MAX, isGlanceImage, textFile, type GlanceFile } from "../../state/glanceFiles";

/** A file waiting in the box, with what its chip says. */
export interface Attachment { file: GlanceFile; id: string; /** Under the name: a size in words. */ note?: string; /** A picture's own small view. */ src?: string; /** Draw it large enough to check: the person has not seen this picture before. */ look?: true }

export const ATTACH_WORDS = {
  type: "This kind of picture can't be opened here. Save it as PNG or JPEG, then add that.",
  folder: "This is a folder. Add the files in it.",
  file: "This file could not be opened.",
  full: "There is no room for this file in this message. Send it in the next one.",
  heavy: "This file is larger than 24 MB.",
  big: "That picture is too large to send from here. Open Mini to send it.",
  unreadable: "That picture could not be read.",
  nothing: "There is no text or picture to add. Copy one first.",
  tooMany: "That is as much as one message can carry from here.",
  gone: "What you added to this message is gone. Add it again.",
  screen: "Mini could not take that picture. Try again.",
} as const;

/** The longest side a vision model looks at; larger is only heavier. The same figure as the Agent's composer. */
const SIDE = 1568;
const LADDER: readonly { side: number; as?: string; quality?: number }[] = [
  { side: SIDE }, { side: SIDE, as: "image/jpeg", quality: 0.85 }, { side: 1280, as: "image/jpeg", quality: 0.78 }, { side: 1024, as: "image/jpeg", quality: 0.68 }, { side: 768, as: "image/jpeg", quality: 0.6 },
];
let seq = 0;
const nextId = () => { seq += 1; return `f${seq}`; };
const bytesOfBlob = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

async function encode(bmp: ImageBitmap, type: string, step: (typeof LADDER)[number]): Promise<Blob | null> {
  const scale = Math.min(1, step.side / Math.max(bmp.width, bmp.height, 1));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  if (step.as === "image/jpeg") { ctx.fillStyle = "white"; ctx.fillRect(0, 0, c.width, c.height); } // a JPEG has no see-through parts: they must not turn black
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, step.as ?? type, step.quality));
}

/** A picture, ready to send. Throws a sentence for the person when it cannot be. */
export async function attachPicture(blob: Blob, name = "Copied picture"): Promise<Attachment> {
  const made = async (b: Blob): Promise<Attachment> => {
    const file: GlanceFile = { name, mimeType: b.type, data: base64Of(await bytesOfBlob(b)) };
    return { id: nextId(), file, src: `data:${b.type};base64,${file.data}` };
  };
  const bmp = typeof createImageBitmap === "function" ? await createImageBitmap(blob).catch(() => null) : null;
  if (!bmp) {
    if (!isGlanceImage(blob.type)) throw new Error(ATTACH_WORDS.type);
    if (!blob.size) throw new Error(ATTACH_WORDS.unreadable);
    if (blob.size > GLANCE_IMAGE_BYTES) throw new Error(ATTACH_WORDS.big);
    return made(blob);
  }
  try {
    // Sent as it is when it is small already: a GIF keeps moving and a screenshot keeps its sharp letters.
    if (isGlanceImage(blob.type) && blob.size <= GLANCE_IMAGE_BYTES && (blob.type === "image/gif" || Math.max(bmp.width, bmp.height) <= SIDE)) return await made(blob);
    for (const step of LADDER) {
      const out = await encode(bmp, isGlanceImage(blob.type) && blob.type !== "image/gif" ? blob.type : "image/png", step).catch(() => null);
      if (out?.size && out.size <= GLANCE_IMAGE_BYTES && isGlanceImage(out.type)) return await made(out);
    }
    throw new Error(ATTACH_WORDS.big);
  } finally { bmp.close(); }
}

/** A picture of the screen the person just asked for (state/screenPicture.ts). */
export const attachScreen = async (blob: Blob): Promise<Attachment> => ({ ...(await attachPicture(blob, "Your screen")), look: true });

/** Text, as a file beside the words. */
export function attachText(text: string): Attachment {
  const f = textFile(text);
  if (!f) throw new Error(ATTACH_WORDS.nothing);
  const { chars: n, cut, ...file } = f;
  return { id: nextId(), file, note: chars(n, cut) };
}

/** Something the person dropped, pasted or picked: a file, why it cannot be read, or one more than a message takes. */
export type Added = { name: string; blob: Blob } | { name: string; refused: string } | { name: string; extra: true };

/** The files a drop or a paste carries. A folder arrives as a file that cannot be read, so it is told apart here, while it can be. */
export function filesIn(d: DataTransfer | null): Added[] {
  const folders = new Set([...(d?.items ?? [])].flatMap((it) => { const e = it.kind === "file" ? it.webkitGetAsEntry?.() : null; return e?.isDirectory ? [e.name] : []; }));
  return [...(d?.files ?? [])].map((f) => (folders.has(f.name) ? { name: f.name, refused: ATTACH_WORDS.folder } : { name: f.name, blob: f }));
}

/** What a picture is by its first bytes; a dialog gives no type, and a name can be wrong. Undefined: not a picture. */
export function pictureType(b: Uint8Array): string | undefined {
  const s = String.fromCharCode(...b.subarray(0, 16)), at = (i: number, t: string) => s.startsWith(t, i);
  if (at(0, "\x89PNG\r\n")) return "image/png";
  if (at(0, "\xff\xd8\xff")) return "image/jpeg";
  if (at(0, "GIF8")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(4, "ftyp") && /^(?:hei[cfmsx]|hev[cx]|mif1|msf1|avi[fs])/.test(s.slice(8))) return at(8, "avi") ? "image/avif" : "image/heic";
  if (at(0, "II*\0") || at(0, "MM\0*")) return "image/tiff";
  // Bytes 6 to 9 of a bitmap are always empty; text that starts with BM has none.
  return at(0, "BM") && at(6, "\0\0\0\0") ? "image/bmp" : undefined;
}

/**
 * A file's name on its chip and in the message: no folders, no characters that hide or turn what is read, and the ending kept when it is
 * long. The Agent cleans it again.
 */
export function fileName(raw: string): string {
  const name = (raw.split(/[\\/]/).pop() ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/["'`<>]/g, "").replace(/\s+/g, " ").trim() || "File";
  if (name.length <= GLANCE_NAME_MAX) return name;
  const end = /\.[^.]{1,8}$/.exec(name)?.[0] ?? "";
  return `${name.slice(0, GLANCE_NAME_MAX - 1 - end.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…${end}`;
}

const chars = (n: number, cut?: boolean) => (cut ? `First ${n.toLocaleString()} characters` : `${n.toLocaleString()} character${n === 1 ? "" : "s"}`);
/** Under the name: how much of the file goes. */
function sizeWords({ text, cut, pages, upTo }: FileWords): string {
  if (!pages) return chars(text.length, cut);
  return !cut ? `${pages} page${pages === 1 ? "" : "s"}` : upTo === 1 ? `Page 1 of ${pages}` : `First ${upTo} of ${pages} pages`;
}

/** Any file, ready to send: a picture as a picture, a document as its words. Throws a sentence for the person when it cannot be. */
export async function attachFile(blob: Blob, raw: string): Promise<Attachment> {
  const name = fileName(raw);
  const head = await blob.slice(0, 16).arrayBuffer().catch(() => { throw new Error(ATTACH_WORDS.file); });
  const type = pictureType(new Uint8Array(head));
  if (type) return attachPicture(blob.type === type ? blob : new Blob([blob], { type }), name);
  // The readers come when the first file does: most messages carry none.
  const { readFileWords } = await import("@mini/filetext");
  const CUT = "\n[cut: this is only the start of the file]";
  const words = await readFileWords(blob, GLANCE_TEXT_FILE_MAX - CUT.length);
  const f = textFile(words.kind === "text" && words.cut ? words.text + CUT : words.text, name);
  if (!f) throw new Error(ATTACH_WORDS.file);
  return { id: nextId(), file: { name: f.name, mimeType: f.mimeType, data: f.data }, note: sizeWords(words) };
}

/** The sentence an error holds, when it is one written for the person here. */
export function forPerson(e: unknown): string | undefined {
  const m = e instanceof Error ? e.message : "";
  return Object.values<string>(ATTACH_WORDS).includes(m) ? m : undefined;
}
/** The same for a file: the readers have sentences of their own. */
export async function whyNot(e: unknown): Promise<string> {
  const m = e instanceof Error ? e.message : "";
  return forPerson(e) ?? ((await import("@mini/filetext").catch(() => null))?.FILE_WORDS.has(m) ? m : ATTACH_WORDS.file);
}

/** What is said of files left out because the message is full. */
export const leftOut = (names: readonly string[]): string => `One message takes up to ${GLANCE_FILES_MAX} files. Not added: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}.`;

/** What was last copied, read because the person pressed the button. */
export async function attachCopied(clipboard: Pick<Clipboard, "read" | "readText"> | undefined = navigator.clipboard): Promise<Attachment> {
  if (typeof clipboard?.read === "function") {
    for (const item of await clipboard.read()) {
      const image = item.types.find(isGlanceImage);
      if (image) return attachPicture(await item.getType(image));
      if (item.types.includes("text/plain")) return attachText(await (await item.getType("text/plain")).text());
    }
    throw new Error(ATTACH_WORDS.nothing);
  }
  if (typeof clipboard?.readText !== "function") throw new Error(ATTACH_WORDS.nothing);
  return attachText(await clipboard.readText());
}
