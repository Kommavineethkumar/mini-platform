// What a headless caller of `agent.ask.v1` may hand in and gets back (D63, the channels bridge): files in as bytes in the
// input, a run id of its own so it can follow the run, and the files the run wrote. Pure: no platform, no storage.
//
// Files in are `{name, mimeType, data}` with `data` the bytes as base64, and nothing else: an attachment cannot name a
// path, a URL or a storage key, so it can never read what its caller could not. They become the same `ContextAttachment`s
// the composer makes (`image`, `file`), marked `untrusted` so `userContent` puts the loop's notice on them.
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_TEXT } from "./launch";
import { normalizedImageType } from "./vision";
import type { ContextAttachment, FileRecord } from "./types";

const KIB = 1024;
const MIB = 1024 * KIB;

/** Every cap on `agent.ask.v1`'s files, in and out. */
export const ASK_FILE_LIMITS = {
  /** Attachments on one ask: what one message in the composer carries. */
  count: MAX_ATTACHMENTS,
  /** One image, decoded: the composer's ceiling (`MAX_IMAGE_BYTES`). */
  imageBytes: 4 * MIB,
  /** One text document, decoded. Only its first `textChars` characters reach the model. */
  textBytes: 256 * KIB,
  /** All attachments of one ask together, decoded. */
  totalBytes: 6 * MIB,
  /** Characters of one text document the model sees: the loop's own limit for an attachment. */
  textChars: MAX_ATTACHMENT_TEXT,
  /** Characters of a file's name kept as its label. */
  name: 60,
  /** Files listed in the answer (the newest); the rest are counted in `filesOmitted`. */
  outFiles: 10,
  /** Characters of a listed file's path; a longer one is not listed. */
  outPath: 1024,
} as const;

/** A caller's own run id: `run_` and 12 to 60 of `a-z0-9`. Nothing that could be a storage key separator or a path. */
const RUN_ID = /^run_[a-z0-9]{12,60}$/;

/** Text types beside `text/*` that are plain text. */
const TEXT_TYPES = new Set(["application/json", "application/x-ndjson", "application/xml", "application/yaml", "application/x-yaml", "application/toml", "application/csv", "application/javascript"]);
const KEYS = new Set(["name", "mimeType", "data"]);
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

const invalid = (message: string): Error => Object.assign(new Error(message), { code: "invalid_input" });
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The run id a caller asked for, or `invalid_input`. */
export function parseAskRunId(v: unknown): string {
  if (typeof v !== "string" || !RUN_ID.test(v)) throw invalid("runId must be run_ followed by 12 to 60 lower-case letters or digits");
  return v;
}

/**
 * Characters that draw nothing or reorder what is drawn: bidirectional controls, zero-width and other format characters,
 * fillers that render as blank. The same set the host takes out of a sender's name (`invisible` in channels/text.rs).
 */
// biome-ignore lint/suspicious/noMisleadingCharacterClass: the set is invisible code points matched one at a time, as in guard.ts
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u3164\uffa0\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\ufe00-\ufe0f\ufeff\ufff9-\ufffb\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/gu;

/**
 * A file name as a label: no control characters, nothing invisible, no folders, at most `ASK_FILE_LIMITS.name` characters.
 * Quotes and angle brackets go too: the name is shown to the model inside quotes (`label="…"` on its context block, and
 * `the attached file '…'` in the untrusted notice), and a name must not be able to end either. Other punctuation stays.
 */
function labelOf(name: unknown, fallback: string): string {
  if (typeof name !== "string") return fallback;
  let clean = "";
  for (const ch of name.replace(INVISIBLE, "")) {
    const c = ch.codePointAt(0) ?? 0;
    clean += c < 0x20 || (c >= 0x7f && c <= 0x9f) ? " " : ch;
  }
  const base = clean.split(/[\\/]/).pop()?.replace(/["'`<>]/g, "").replace(/\s+/g, " ").trim() ?? "";
  return base.slice(0, ASK_FILE_LIMITS.name) || fallback;
}

const b64Value = (c: number): number => (c >= 65 && c <= 90 ? c - 65 : c >= 97 && c <= 122 ? c - 71 : c >= 48 && c <= 57 ? c + 4 : c === 43 ? 62 : 63);

/** The first `limit` bytes of padded base64 (already checked against `B64`). */
function decodeBase64(data: string, limit = Infinity): Uint8Array {
  const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  const size = Math.min(limit, (data.length / 4) * 3 - pad);
  const out = new Uint8Array(size);
  for (let i = 0, o = 0; o < size; i += 4) {
    const n = (b64Value(data.charCodeAt(i)) << 18) | (b64Value(data.charCodeAt(i + 1)) << 12) | ((data.charCodeAt(i + 2) === 61 ? 0 : b64Value(data.charCodeAt(i + 2))) << 6) | (data.charCodeAt(i + 3) === 61 ? 0 : b64Value(data.charCodeAt(i + 3)));
    out[o++] = n >> 16;
    if (o < size) out[o++] = (n >> 8) & 255;
    if (o < size) out[o++] = n & 255;
  }
  return out;
}

/** Strict UTF-8 as text, or undefined: a stray byte, an overlong or surrogate sequence, or a NUL means it is not plain text. */
function utf8Text(bytes: Uint8Array): string | undefined {
  let out = "";
  let chunk: number[] = [];
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    const more = b < 0x80 ? 0 : b >= 0xc2 && b <= 0xdf ? 1 : b >= 0xe0 && b <= 0xef ? 2 : b >= 0xf0 && b <= 0xf4 ? 3 : -1;
    if (more < 0 || b === 0 || i + more >= bytes.length) return undefined;
    let cp = more === 0 ? b : b & (0x3f >> more);
    for (let k = 1; k <= more; k++) {
      const next = bytes[i + k];
      if ((next & 0xc0) !== 0x80) return undefined;
      cp = (cp << 6) | (next & 0x3f);
    }
    if ((more === 2 && cp < 0x800) || (more === 3 && cp < 0x10000) || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return undefined;
    if (cp > 0xffff) chunk.push(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff));
    else chunk.push(cp);
    if (chunk.length >= 8192) {
      out += String.fromCharCode(...chunk);
      chunk = [];
    }
    i += more + 1;
  }
  return out + String.fromCharCode(...chunk);
}

/** Do the first bytes say what the type says? A text file called an image would otherwise reach the provider as one. */
function isImageOf(type: string, head: Uint8Array): boolean {
  const at = (i: number, ...want: number[]) => want.every((b, k) => head[i + k] === b);
  if (type === "image/png") return at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (type === "image/jpeg") return at(0, 0xff, 0xd8, 0xff);
  if (type === "image/gif") return at(0, 0x47, 0x49, 0x46, 0x38);
  return at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50);
}

const size = (bytes: number) => (bytes >= MIB ? `${bytes / MIB} MiB` : `${bytes / KIB} KiB`);

/**
 * `agent.ask.v1`'s `attachments` as the turn's attachments, or `invalid_input` saying which cap or rule it broke. Images
 * (PNG, JPEG, WebP, GIF) go to the model as image blocks; plain text (`text/*`, JSON, XML, YAML, TOML, CSV) as a `file`
 * context block, cut at `textChars`. Nothing else is taken: the model path has no document block, so a PDF is refused.
 */
export function parseAskAttachments(v: unknown): ContextAttachment[] {
  const L = ASK_FILE_LIMITS;
  if (!Array.isArray(v)) throw invalid("attachments must be a list of {name, mimeType, data}");
  if (v.length > L.count) throw invalid(`at most ${L.count} attachments on one ask`);
  let total = 0;
  return v.map((raw, i): ContextAttachment => {
    const nth = `attachment ${i + 1}`;
    if (!isRecord(raw) || Object.keys(raw).some((k) => !KEYS.has(k))) throw invalid(`${nth} must have only name, mimeType and data (its bytes as base64): a path or a URL is never read`);
    if (raw.name !== undefined && typeof raw.name !== "string") throw invalid(`${nth}: name must be text`);
    if (typeof raw.mimeType !== "string" || !raw.mimeType) throw invalid(`${nth}: mimeType is required`);
    const type = raw.mimeType.split(";")[0].trim().toLowerCase();
    const imageType = normalizedImageType(type);
    const isText = !imageType && (type.startsWith("text/") || TEXT_TYPES.has(type));
    const label = labelOf(raw.name, imageType ? "Image" : "File");
    const what = `${nth} ("${label}")`;
    if (type === "application/pdf") throw invalid(`${what}: a PDF is not supported. The agent takes images (PNG, JPEG, WebP, GIF) and plain text.`);
    if (!imageType && !isText) throw invalid(`${what}: ${type} is not supported. The agent takes images (PNG, JPEG, WebP, GIF) and plain text.`);
    const data = raw.data;
    const notBase64 = () => invalid(`${what}: data must be the file's bytes as padded base64, with no data: prefix`);
    if (typeof data !== "string" || data.length % 4 !== 0) throw notBase64();
    // Weighed by its length first: data over a cap is refused without being read.
    const bytes = (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
    const most = imageType ? L.imageBytes : L.textBytes;
    if (bytes > most) throw invalid(`${what} is larger than ${size(most)}`);
    total += bytes;
    if (total > L.totalBytes) throw invalid(`attachments may weigh ${size(L.totalBytes)} in all`);
    if (!B64.test(data)) throw notBase64();
    if (bytes <= 0) throw invalid(`${what} is empty`);
    if (imageType) {
      if (!isImageOf(imageType, decodeBase64(data, 12))) throw invalid(`${what} is not ${imageType} data`);
      return { kind: "image", label, text: "", mediaType: imageType, data, untrusted: true };
    }
    const text = utf8Text(decodeBase64(data));
    if (text === undefined) throw invalid(`${what} is not plain UTF-8 text`);
    const cut = `\n[cut: only the first ${L.textChars.toLocaleString("en-US")} characters of this file are shown]`;
    return { kind: "file", label, text: text.length > L.textChars ? `${text.slice(0, L.textChars - cut.length)}${cut}` : text, untrusted: true };
  });
}

/** One file a run wrote, as `agent.ask.v1` reports it. */
export interface AskFile {
  /** The file's name (the last part of `path`). */
  name: string;
  /**
   * Where the run wrote it, as the writing action reported it: relative to the run's workspace folder (or absolute inside
   * it). The host reads it with its own confined file read (`host.fs` `read`, rooted at that workspace); it is not a URL.
   */
  path: string;
  /** Guessed from the name. The run's writers take text only, so an unknown ending is `text/plain`. */
  mimeType: string;
  /** Bytes written, when the writing action said. The file may have changed since. */
  size?: number;
  /** The run made it (false: it replaced a file that was already there). */
  created: boolean;
}

const MIME: Record<string, string> = {
  md: "text/markdown", markdown: "text/markdown", txt: "text/plain", csv: "text/csv", tsv: "text/tab-separated-values", html: "text/html", htm: "text/html", css: "text/css",
  json: "application/json", xml: "application/xml", yaml: "application/yaml", yml: "application/yaml", toml: "application/toml", svg: "image/svg+xml", js: "text/javascript", mjs: "text/javascript",
};

/** The files a finished run wrote at a path (`Run.files`), newest last, at most `outFiles` of them. App records (a note, a task) are not files. */
export function askFiles(files: FileRecord[] | undefined): { files?: AskFile[]; filesOmitted?: number } {
  const L = ASK_FILE_LIMITS;
  const written = (files ?? []).filter((f): f is FileRecord & { path: string } => typeof f.path === "string" && !!f.path && f.path.length <= L.outPath);
  if (!written.length) return {};
  const shown = written.slice(-L.outFiles).map((f): AskFile => {
    const name = f.path.split(/[\\/]/).pop() || f.path;
    const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
    return { name, path: f.path, mimeType: MIME[ext] ?? "text/plain", ...(typeof f.bytes === "number" ? { size: f.bytes } : {}), created: !f.existed };
  });
  return { files: shown, ...(written.length > shown.length ? { filesOmitted: written.length - shown.length } : {}) };
}
