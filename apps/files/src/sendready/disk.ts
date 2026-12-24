// Pictures ready to send (Labs): pictures read whole and copies written, through Mini and in pieces, because one call carries 10 MB.
import { mini } from "@mini/sdk";
import { formatBytes } from "../core";
import { wrote } from "../newhere/own";
import { pathSafety, requireSafePath, WORKSPACE } from "../policy";
import { ReadyProblem } from "./make";

const PIECE = 9 * 1024 * 1024;
/** A photo larger than this is not read into memory. */
export const MAX_FILE = 60 * 1024 * 1024;

const decode = (base64: string) => { const bin = atob(base64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
export function encode(bytes: Uint8Array): string {
  let bin = "";
  for (let at = 0; at < bytes.length; at += 0x8000) bin += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(bin);
}

export async function readWhole(path: string, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const safety = pathSafety(path);
  if (safety.blocked) throw new ReadyProblem(safety.reason ?? "This path is blocked.");
  if (size > MAX_FILE) throw new ReadyProblem(`It is ${formatBytes(size)}. Files can take pictures up to ${formatBytes(MAX_FILE)}.`);
  let out: Uint8Array<ArrayBuffer> | undefined;
  for (let at = 0; ;) {
    const got = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset: at, length: PIECE }), piece = decode(got.data);
    if (!got.size || got.size > MAX_FILE) throw new ReadyProblem(got.size ? "It became too large to read." : "The file is empty.");
    out ??= new Uint8Array(got.size);
    if (got.size !== out.length || at + piece.length > out.length || !piece.length) throw new ReadyProblem("It changed while Files was reading it.");
    out.set(piece, at);
    at += piece.length;
    if (at === out.length) return out;
  }
}

/** Writes a new file and never over one. When it breaks off part way, `undo` takes back what was written. */
export async function writeNew(path: string, bytes: Uint8Array, undo: (path: string) => Promise<unknown>): Promise<void> {
  const target = `${WORKSPACE}/${requireSafePath(path)}`;
  await mini.cap("host.fs", "create", { path: target, content: encode(bytes.subarray(0, PIECE)), encoding: "base64" });
  try { for (let at = PIECE; at < bytes.length; at += PIECE) await mini.cap("host.fs", "write", { path: target, content: encode(bytes.subarray(at, at + PIECE)), encoding: "base64", append: true }); }
  catch (error) { await undo(path).catch(() => {}); throw error; }
  wrote(path);
}
