// Text out of a file's bytes, and names that are safe to use for a file. Pure.

/** Why a file could not be read, in words for the person. Everything here that refuses a file throws this. */
export class FileRefusal extends Error {
  constructor(message: string, readonly reason: "too-big" | "not-text" | "damaged" | "locked" | "packing" | "too-many") {
    super(message);
    this.name = "FileRefusal";
  }
}

export const megabytes = (bytes: number): string => `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;

/** The words to show for anything thrown while a file was read. */
export function refusalWords(e: unknown): string {
  return e instanceof FileRefusal ? e.message : "This file could not be read. It may be damaged.";
}

/**
 * The text in these bytes. UTF-8 and UTF-16 with a mark are read as such; anything that is not good UTF-8 is read in the old
 * Windows encoding, which many exports still use. Bytes that are plainly not text are refused.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 8192).includes(0)) throw new FileRefusal("This is not a text file.", "not-text");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Reads a picked or dropped file, refusing one that is over the limit before any of it is read. */
export async function readBytes(file: Pick<File, "size" | "arrayBuffer">, maxBytes: number): Promise<Uint8Array> {
  if (file.size > maxBytes) throw new FileRefusal(`This file is larger than ${megabytes(maxBytes)}.`, "too-big");
  return new Uint8Array(await file.arrayBuffer());
}

export async function readText(file: Pick<File, "size" | "arrayBuffer">, maxBytes: number): Promise<string> {
  return decodeText(await readBytes(file, maxBytes));
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\\/:*?"<>|\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g;
/** Names Windows keeps for devices, with or without an ending. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A title as a file name that any system can hold: no folders, no reserved names, at most 80 characters. No ending is added. */
export function fileTitle(title: string, fallback: string): string {
  const clean = title.replace(UNSAFE, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "").trim();
  const short = Array.from(clean).slice(0, 80).join("").replace(/[. ]+$/, "");
  if (!short) return fallback;
  return RESERVED.test(short) ? `${short.replace(/\..*$/, "")} file` : short;
}

/** Gives each name once: the second "Plan" is "Plan 2". Case does not tell two files apart on every system, so it does not here. */
export function uniqueNames(): (name: string) => string {
  const seen = new Set<string>();
  return (name) => {
    let next = name;
    for (let n = 2; seen.has(next.toLowerCase()); n++) next = `${name} ${n}`;
    seen.add(next.toLowerCase());
    return next;
  };
}

/** "2026-12-24", in the person's own time, for the end of an export's name. */
export function dayStamp(at: Date = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
