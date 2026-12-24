// "Read what a file says" (`files.text.read.v1`, docs/design/recipes-read-inside.md): the words of a PDF, a Word, Excel or PowerPoint
// file or a plain text, read by Files' worker with no window open. It reads and changes nothing, and does not count as opening the
// file. Why there are no words is said in `note`, as an answer and not an error: a recipe can then leave that file and say so.
//
// Who may ask: the person, Files' own screens, and a step of a recipe that Recipes runs for the person. An agent, a run an agent
// started and any other app are refused in words: how much of the person's files agents may read is the person's to decide.
import type { WorkerCtx } from "@mini/sdk/worker";
import { headKind, type HeadlessKind, OFFICE_ERRORS, officeWords, plainWords, TEXT_BYTES } from "@mini/filetext/headless";
import { ZipError } from "@mini/filetext/zip";
import { formatBytes } from "../core";
import { inflate } from "../pdfpages/pdf/inflate";
import { PdfProblem } from "../pdfpages/pdf/objects";
import { pdfWords } from "./pdfWords";

const MB = 1024 * 1024;
export const WORDS = { chars: 40_000, mostChars: 200_000, pages: 30, pdfBytes: 20 * MB, officeBytes: 10 * MB, pdfMs: 12_000, unpacked: 10 * MB, piece: 1 * MB } as const;

export interface WordsInput { path: string; maxChars?: number }
export interface WordsOutput {
  path: string; name: string;
  /** "other": a file that holds no words, such as a picture. */
  kind: HeadlessKind | "other";
  text: string;
  /** A PDF only. */
  pages?: number;
  truncated: boolean;
  /** What a person should know: why there is no text, or what was left out. */
  note?: string;
}
export type WordsActions = { "files.text.read.v1": { input: WordsInput; output: WordsOutput } };

export const NOT_YOU = "Only you, or a recipe you run, can have Files read what a document says. An agent or another app can't.";
const FILES = "dev.mini.files", RECIPES = "dev.mini.recipes";
/** `task`: the call is part of an agent's run, whoever passed it on. */
export function mayReadWords(actor: unknown, task: unknown): boolean {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  return !task && (a?.kind === "user" || (a?.kind === "app" && (a.appId === FILES || a.appId === RECIPES)));
}

export const WHY = {
  empty: "This file is empty.",
  other: "This kind of file holds no words that Files can read.",
  scan: "This PDF has no text in it. It may be a scan.",
  locked: "This PDF is locked, with a password or against changes, so what it says can’t be read here.",
  damaged: "This file is damaged, so it can’t be read.",
  slow: "This PDF takes too long to read here.",
  packed: "This file is too big to read here once it is unpacked.",
  letters: "This PDF doesn’t say which letters it shows, so words are missing.",
  start: "Only the start of it was read.",
  blank: "There is no text in this file.",
} as const;
const tooBig = (most: number) => `This file is larger than ${formatBytes(most)}, which is more than can be read here.`;

const CODE = new Uint8Array(256).fill(255);
for (const [i, c] of [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"].entries()) CODE[c.charCodeAt(0)] = i;
/** Bytes from the text the host hands them over as (a worker has no `atob`), put into `into` from `at`. How many there were. */
export function putBase64(text: string, into: Uint8Array, at: number): number {
  const from = at;
  let bits = 0, held = 0;
  for (let i = 0; i < text.length && at < into.length; i++) {
    const v = CODE[text.charCodeAt(i) & 255] ?? 255;
    if (v === 255) continue;
    bits = ((bits << 6) | v) & 0xffff; held += 6;
    if (held >= 8) { held -= 8; into[at++] = (bits >> held) & 255; }
  }
  return at - from;
}

/** How much of one file is read, where it is less than usual. */
export type WordsLimits = Pick<{ [K in keyof typeof WORDS]: number }, "pages" | "pdfBytes" | "officeBytes" | "pdfMs">;

export interface WordsDeps {
  stat(ctx: WorkerCtx, path: string): Promise<{ exists?: boolean; kind?: string; size?: number }>;
  hostPath(path: string): string;
  /** A path inside the workspace that is not closed or in Trash, or an error in words. */
  outsideTrash(input: unknown): string;
}
const coded = (code: "not_found" | "invalid_input" | "forbidden", message: string) => Object.assign(new Error(message), { code });

const unpackIn = (ms: number) => (data: Uint8Array, most: number): Uint8Array => {
  try { return inflate(data, most, Date.now() + ms); } catch { throw new ZipError("unpackedBig"); }
};

export function wordsActions(d: WordsDeps) {
  const bytesOf = async (ctx: WorkerCtx, path: string, size: number): Promise<Uint8Array> => {
    const out = new Uint8Array(size);
    let at = 0;
    while (at < size) {
      const got = await ctx.cap<{ data?: string; content?: string }>("host.fs", "read", { path: d.hostPath(path), offset: at, length: Math.min(WORDS.piece, size - at), encoding: "base64" });
      const n = putBase64(got.data ?? got.content ?? "", out, at);
      if (!n) break; // it got shorter meanwhile
      at += n;
    }
    return out.subarray(0, at);
  };

  const read = async (ctx: WorkerCtx, path: string, name: string, size: number, maxChars: number, most: WordsLimits = WORDS): Promise<Omit<WordsOutput, "path" | "name">> => {
    const none = (kind: WordsOutput["kind"], note: string, more: Partial<WordsOutput> = {}) => ({ kind, text: "", truncated: false, note, ...more });
    if (!size) return none("other", WHY.empty);
    const head = await bytesOf(ctx, path, Math.min(size, 1100)), kind = headKind(head);
    if (kind === "pdf") {
      if (size > most.pdfBytes) return none("pdf", tooBig(most.pdfBytes));
      try {
        const got = pdfWords(await bytesOf(ctx, path, size), { maxChars, pages: most.pages, until: Date.now() + most.pdfMs, bytes: WORDS.unpacked });
        if (!got.text.trim()) return none("pdf", got.lost ? WHY.letters : WHY.scan, { pages: got.pages, truncated: got.cut });
        const notes = [
          ...(got.read < got.pages ? [`Only the first ${got.read} of ${got.pages} pages were read.`] : got.cut ? [WHY.start] : []),
          ...(got.silent ? [`${got.silent} of the ${got.read} pages ${got.silent === 1 ? "has" : "have"} no text and may be ${got.silent === 1 ? "a scan" : "scans"}.`] : []),
          ...(got.lost * 4 > got.text.length ? [WHY.letters] : []),
        ];
        return { kind: "pdf", text: got.text, pages: got.pages, truncated: got.cut, ...(notes.length ? { note: notes.join(" ") } : {}) };
      } catch (e) {
        if (!(e instanceof PdfProblem)) ctx.log("a PDF could not be read", String((e as Error)?.message ?? e).slice(0, 200));
        const why = e instanceof PdfProblem ? e.kind : "damaged";
        return none("pdf", why === "locked" ? WHY.locked : why === "large" ? WHY.packed : why === "slow" ? WHY.slow : WHY.damaged);
      }
    }
    if (kind === "office") {
      const guess: WordsOutput["kind"] = /\.xlsx?$/i.test(name) ? "sheet" : /\.pptx?$/i.test(name) ? "slides" : /\.docx?$/i.test(name) ? "word" : "other";
      if (guess === "other") return none("other", WHY.other); // some other zip
      if (size > most.officeBytes) return none(guess, tooBig(most.officeBytes));
      try {
        const got = await officeWords(name, await bytesOf(ctx, path, size), maxChars, unpackIn(most.pdfMs));
        return { kind: got.kind, text: got.text, truncated: got.cut, ...(got.cut ? { note: WHY.start } : {}) };
      } catch (e) {
        const said = (e as Error).message;
        return none(said === OFFICE_ERRORS.type ? "other" : guess, said === OFFICE_ERRORS.type ? WHY.other : said === OFFICE_ERRORS.none ? WHY.blank : said === OFFICE_ERRORS.damaged ? WHY.damaged : said);
      }
    }
    const bytes = Math.min(size, TEXT_BYTES), got = plainWords(await bytesOf(ctx, path, bytes), bytes === size, maxChars);
    if (!got) return none("other", WHY.other);
    if (!got.text.trim()) return none("text", WHY.blank);
    return { kind: "text", text: got.text, truncated: got.cut, ...(got.cut ? { note: WHY.start } : {}) };
  };

  const actions = {
    async "files.text.read.v1"(input: WordsInput, ctx: WorkerCtx): Promise<WordsOutput> {
      if (!mayReadWords(ctx.actor, ctx.task)) throw coded("forbidden", NOT_YOU);
      const path = d.outsideTrash(input?.path);
      if (!path) throw coded("invalid_input", "Name the file to read.");
      const chars = input.maxChars === undefined ? WORDS.chars : Number(input.maxChars);
      if (!Number.isInteger(chars) || chars < 1 || chars > WORDS.mostChars) throw coded("invalid_input", `"maxChars" must be a whole number from 1 to ${WORDS.mostChars.toLocaleString("en-US")}.`);
      const meta = await d.stat(ctx, path);
      if (!meta.exists) throw coded("not_found", `${path} no longer exists.`);
      if (meta.kind !== "file") throw coded("invalid_input", `${path} is not a file.`);
      const name = path.split("/").at(-1) ?? path;
      return { path, name, ...(await read(ctx, path, name, meta.size ?? 0, chars)) };
    },
  };
  return { actions, read };
}
