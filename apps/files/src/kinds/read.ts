// The bytes of a file, a piece at a time and only read: from Mini's ranged route, or through `host.fs` where a host has no such
// route. Nothing is kept and nothing leaves the device.
import { mini } from "@mini/sdk";
import type { ReadRange } from "../zip/read";
import { pathSafety, WORKSPACE } from "../policy";
import { PIECE } from "./media";

/** A reason in words, meant for the person as it is. */
export class Problem extends Error { constructor(message: string, readonly retry = false) { super(message); } }

const decode = (base64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(base64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** Set once the ranged route has turned out to be missing: not asked again while Files is open. */
let noRoute = false;

/** Why a read failed, in words. */
function wordsOf(e: unknown): Problem {
  if (e instanceof Problem) return e;
  const { code, message } = (e ?? {}) as { code?: string; message?: string };
  if (code === "not_found") return new Problem("It is no longer in this folder.");
  return new Problem(message ? `Mini could not read it: ${message}` : "Mini could not read it.", true);
}

/** Reads pieces of one file of this workspace. `stamp` tells one version of the file from the next, where the host says. */
export function openBytes(path: string, workspace: string | undefined): { piece: (offset: number, length: number, signal?: AbortSignal) => Promise<{ bytes: Uint8Array<ArrayBuffer>; stamp?: string }>; range: ReadRange } {
  const safety = pathSafety(path);
  const here = () => {
    if (safety.blocked) throw new Problem(safety.reason ?? "This path is blocked.");
    if (workspace !== mini.context?.workspace) throw new Problem("The workspace changed. Pick the file again.");
  };
  const piece = async (offset: number, length: number, signal?: AbortSignal): Promise<{ bytes: Uint8Array<ArrayBuffer>; stamp?: string }> => {
    here();
    signal?.throwIfAborted();
    if (length <= 0) return { bytes: new Uint8Array() };
    if (!noRoute && mini.fs.fetchBlobRange) {
      let got: Response | undefined;
      try { got = await mini.fs.fetchBlobRange(`${WORKSPACE}/${path}`, { start: offset, end: offset + length - 1 }); } catch { /* the other way, below */ }
      here();
      signal?.throwIfAborted();
      if (got?.status === 206) return { bytes: new Uint8Array(await got.arrayBuffer()), stamp: got.headers.get("etag") ?? undefined };
      if (got?.status === 416) return { bytes: new Uint8Array() };
      // Any other answer says it better through `host.fs`, whose refusals have words. A host without the route is not asked twice.
      if (got && (got.status === 404 || got.status === 405) && !/json/.test(got.headers.get("content-type") ?? "")) noRoute = true;
    }
    let read: Awaited<ReturnType<typeof mini.fs.read>>;
    try { read = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset, length }); } catch (e) { throw wordsOf(e); }
    here();
    signal?.throwIfAborted();
    return { bytes: decode(read.data) };
  };
  return {
    piece,
    range: async (offset, length) => {
      if (length <= PIECE) return (await piece(offset, length)).bytes;
      const out = new Uint8Array(length);
      let at = 0;
      while (at < length) {
        const { bytes } = await piece(offset + at, Math.min(PIECE, length - at));
        if (!bytes.length) break;
        out.set(bytes.subarray(0, length - at), at);
        at += bytes.length;
      }
      return out.subarray(0, at);
    },
  };
}

/** A whole sound or video as one Blob the browser can play from. */
export async function readMedia(path: string, size: number, type: string, workspace: string | undefined, signal: AbortSignal, progress: (done: number) => void): Promise<Blob> {
  const { piece } = openBytes(path, workspace), parts: Blob[] = [];
  let at = 0, stamp: string | undefined;
  while (at < size) {
    const got = await piece(at, Math.min(PIECE, size - at), signal);
    if (!got.bytes.length) break;
    if (at && got.stamp !== stamp) throw new Problem("The file changed while it was being read.", true);
    stamp = got.stamp;
    parts.push(new Blob([got.bytes]));
    at += got.bytes.length;
    progress(at);
  }
  if (!at) throw new Problem("The file is empty.");
  return new Blob(parts, { type });
}
