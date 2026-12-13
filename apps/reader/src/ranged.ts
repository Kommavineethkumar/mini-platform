// Reading a big workspace PDF in slices over the existing `host.fs` capability channel: `read { path, offset, length }`.
// No token ever goes into a URL, it works the same on desktop and over a future mobile IPC, and it needs nothing from the
// network. pdf.js asks for byte ranges (a `PDFDataRangeTransport`, built in pdf.ts); this file turns those requests into a
// few large, cached, de-duplicated reads, and decides whether the host can do ranges at all.
//
// Older dev hosts ignore `offset`/`length` and answer with the whole file (or refuse files over 10 MB): `openWorkspaceBytes`
// notices and falls back to one whole-file read, so the same Reader build works before and after the host change.
import { mini } from "@mini/sdk";
import { MAX_PDF_BYTES } from "./core";

export const MIB = 1024 * 1024;
/** Files up to this size are read whole in one call (a range transport would only add round trips). */
export const WHOLE_FILE_MAX = 4 * MIB;
/** Size of one `host.fs` read. Big enough to amortise the round trip, small enough to keep memory and latency low. */
export const SLICE_BYTES = 2 * MIB;
/** Slices kept in memory (pdf.js keeps what it has loaded itself; this only avoids re-reading neighbours). */
export const SLICE_CACHE = 6;

export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;

/** A PDF that is read on demand. `initial` is the first slice, handed to pdf.js up front (header, often the xref of linearised files). */
export interface RangeSource {
  length: number;
  initial: Uint8Array;
  /** Bytes `[begin, end)`; `end` is clamped to `length`. */
  read(begin: number, end: number): Promise<Uint8Array>;
  /** Number of `host.fs` reads made so far (diagnostics and tests). */
  readonly reads: number;
}

export function decodeBase64(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** One ranged read of a host.fs file. The host answers `{ content }` in base64 when asked for it. */
export const hostRead = (path: string): ReadRange => async (offset, length) => {
  const r = await mini.cap<{ content: string }>("host.fs", "read", { path, encoding: "base64", offset, length });
  return decodeBase64(r.content);
};

/** Slice-aligned reads with an LRU cache and in-flight de-duplication, over any `ReadRange`. */
export function makeRangeSource(length: number, initial: Uint8Array, read: ReadRange, sliceBytes = SLICE_BYTES, cacheSlices = SLICE_CACHE): RangeSource {
  const cache = new Map<number, Uint8Array>();
  // The LRU only holds completed slices; evicting a pending read would start needless overlapping I/O.
  const pending = new Map<number, Promise<Uint8Array>>();
  const slices = Math.ceil(length / sliceBytes);
  let reads = 0;
  cache.set(0, initial);

  const slice = (i: number): Promise<Uint8Array> => {
    const hit = cache.get(i);
    if (hit) { cache.delete(i); cache.set(i, hit); return Promise.resolve(hit); } // most recently used last
    const reading = pending.get(i);
    if (reading) return reading;
    const offset = i * sliceBytes;
    const want = Math.min(sliceBytes, length - offset);
    const p = (async () => {
      reads++;
      let last: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt && (last as { name?: string } | null)?.name === "AbortError") break; // put away: no second try
        try {
          const bytes = await read(offset, want);
          if (bytes.length !== want) throw new Error(`short read at ${offset}: ${bytes.length} of ${want} bytes`);
          cache.set(i, bytes);
          while (cache.size > cacheSlices) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) break;
            cache.delete(oldest);
          }
          return bytes;
        } catch (e) { last = e; }
      }
      throw last;
    })().finally(() => { pending.delete(i); });
    pending.set(i, p);
    return p;
  };

  return {
    length, initial,
    get reads() { return reads; },
    async read(begin, end) {
      const b = Math.max(0, Math.floor(begin)), e = Math.min(length, Math.floor(end));
      if (e <= b) return new Uint8Array(0);
      const first = Math.floor(b / sliceBytes), last = Math.min(slices - 1, Math.floor((e - 1) / sliceBytes));
      const parts = await Promise.all(Array.from({ length: last - first + 1 }, (_, k) => slice(first + k)));
      if (parts.length === 1) return parts[0]!.subarray(b - first * sliceBytes, e - first * sliceBytes);
      const out = new Uint8Array(e - b);
      let at = 0;
      parts.forEach((part, k) => {
        const from = Math.max(b, (first + k) * sliceBytes) - (first + k) * sliceBytes;
        const to = Math.min(e, (first + k + 1) * sliceBytes) - (first + k) * sliceBytes;
        out.set(part.subarray(from, to), at);
        at += to - from;
      });
      return out;
    },
  };
}

export type OpenedBytes = { kind: "whole"; bytes: Uint8Array } | { kind: "ranged"; source: RangeSource };

const tooBig = () => Object.assign(new Error("larger than 10 MB"), { code: "invalid_input" });

/**
 * Get a workspace PDF's bytes the cheapest way the host allows.
 *  - up to 4 MiB: one whole-file read (the path every host supports);
 *  - bigger: probe with `read { offset: 0, length: 2 MiB }`. A host that honours it gives a range source; a host that
 *    ignores it returns the whole file (used as is); a host that refuses files over 10 MB reports the old "larger than 10 MB".
 */
export async function openWorkspaceBytes(hostPath: string, size: number, read: ReadRange = hostRead(hostPath)): Promise<OpenedBytes> {
  const whole = async (): Promise<OpenedBytes> => {
    if (size > MAX_PDF_BYTES) throw tooBig();
    return { kind: "whole", bytes: decodeBase64(await mini.fs.read(hostPath, { encoding: "base64" })) };
  };
  if (size <= WHOLE_FILE_MAX) return whole();
  let first: Uint8Array;
  try { first = await read(0, SLICE_BYTES); }
  catch (e) {
    const failure = e as { code?: string; message?: string; name?: string } | null;
    // The open was given up while its first slice waited (the folder taken back, then put back): read nothing more for it.
    if (failure?.name === "AbortError") throw e;
    if (size > MAX_PDF_BYTES) {
      // Size alone does not explain a failed ranged read. Only the old host's explicit limit calls for the size hint.
      if ((!failure?.code || failure.code === "invalid_input") && /larger than (?:the )?10 MB\b/i.test(failure?.message ?? "")) throw tooBig();
      throw e;
    }
    if (failure?.code === "not_found") throw e;
    return whole();
  }
  if (first.length > SLICE_BYTES) {
    // `offset`/`length` were ignored: this is the whole file already.
    if (first.length > MAX_PDF_BYTES) throw tooBig();
    return { kind: "whole", bytes: first };
  }
  if (first.length !== SLICE_BYTES) return whole(); // a short answer for a long file: do not trust this host's ranges
  return { kind: "ranged", source: makeRangeSource(size, first, read) };
}
