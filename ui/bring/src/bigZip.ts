// Reading a few files out of a large ZIP without holding the ZIP in memory: only the list at its end and the files that are asked
// for are read, and each one comes as a stream. Meant for the exports of chat services, which carry gigabytes of pictures beside
// the one file that matters. The same care as unzip.ts: sizes are counted as they unpack, and a path that climbs is left out.
import { FileRefusal, megabytes } from "./text";
import { safePath } from "./unzip";

export interface BigZipLimits {
  /** Largest ZIP to open at all. */
  file: number;
  /** Most bytes one entry may take inside the ZIP. */
  packed: number;
  /** Most bytes everything that is read may unpack to. */
  total: number;
  entries: number;
}

export interface StreamedEntry { path: string; name: string; /** What it takes inside the ZIP. */ packed: number; stream(): ReadableStream<Uint8Array> }

const damaged = (): FileRefusal => new FileRefusal("This file is damaged, so it could not be opened.", "damaged");
const packing = (): FileRefusal => new FileRefusal("This file is packed in a way Mini can't read. Unpack it first, then choose the files inside.", "packing");
const DIRECTORY_MAX = 32 * 1024 * 1024;

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

/** Passes bytes on and stops with a refusal once there are more than `max`. What fails to unpack is a damaged file. */
function counted(from: ReadableStream<Uint8Array>, take: (n: number) => void): ReadableStream<Uint8Array> {
  const reader = from.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      let next: ReadableStreamReadResult<Uint8Array>;
      try { next = await reader.read(); } catch { out.error(damaged()); return; }
      if (next.done) { out.close(); return; }
      try { take(next.value.length); } catch (e) {
        await reader.cancel().catch(() => undefined);
        out.error(e);
        return;
      }
      out.enqueue(next.value);
    },
    cancel: (why) => reader.cancel(why).catch(() => undefined),
  });
}

/** The files in a ZIP, in the order it lists them. Nothing is unpacked until an entry is streamed. */
export async function openBigZip(file: Blob, cap: BigZipLimits): Promise<StreamedEntry[]> {
  if (file.size > cap.file) throw new FileRefusal(`This file is larger than ${megabytes(cap.file)}.`, "too-big");
  const tailAt = Math.max(0, file.size - 22 - 0xffff), tail = await bytesOf(file.slice(tailAt)), t = new DataView(tail.buffer);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (t.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw damaged();
  const count = t.getUint16(end + 10, true), size = t.getUint32(end + 12, true), start = t.getUint32(end + 16, true);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || t.getUint16(end + 4, true) !== 0) throw packing();
  if (count > cap.entries || size > DIRECTORY_MAX) throw new FileRefusal(`This file has more than ${cap.entries.toLocaleString("en")} things in it, so it was not opened.`, "too-many");
  if (start + size > tailAt + end) throw damaged();
  const list = await bytesOf(file.slice(start, start + size)), v = new DataView(list.buffer);

  let used = 0;
  const take = (n: number): void => {
    used += n;
    if (used > cap.total) throw new FileRefusal(`This file is larger than ${megabytes(cap.total)} once unpacked.`, "too-big");
  };
  const out: StreamedEntry[] = [], utf8 = new TextDecoder();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > list.length || v.getUint32(p, true) !== 0x02014b50) throw damaged();
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true), packed = v.getUint32(p + 20, true), local = v.getUint32(p + 42, true);
    const nameLength = v.getUint16(p + 28, true), rest = v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (p + 46 + nameLength > list.length) throw damaged();
    const raw = utf8.decode(list.subarray(p + 46, p + 46 + nameLength));
    p += 46 + nameLength + rest;
    const path = /[\\/]$/.test(raw) ? null : safePath(raw);
    if (!path || path.startsWith("__MACOSX/")) continue;
    const open = async (): Promise<ReadableStreamDefaultReader<Uint8Array>> => {
      if (flags & 1) throw new FileRefusal("This file is protected with a password, so it can't be read. Unpack it first, then choose the files inside.", "locked");
      if (packed === 0xffffffff || local === 0xffffffff || (method !== 0 && method !== 8)) throw packing();
      if (packed > cap.packed) throw new FileRefusal(`Something in this file is larger than ${megabytes(cap.packed)}.`, "too-big");
      const head = await bytesOf(file.slice(local, local + 30));
      if (head.length < 30) throw damaged();
      const h = new DataView(head.buffer);
      if (h.getUint32(0, true) !== 0x04034b50) throw damaged();
      const from = local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      if (from + packed > start) throw damaged();
      const data = file.slice(from, from + packed).stream() as ReadableStream<Uint8Array>;
      if (method === 0) return counted(data, take).getReader();
      if (typeof DecompressionStream === "undefined") throw packing();
      return counted(data.pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>), take).getReader();
    };
    out.push({
      path, name: path.slice(path.lastIndexOf("/") + 1), packed,
      stream: () => {
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        return new ReadableStream<Uint8Array>({
          async pull(ctl) {
            reader ??= await open();
            const next = await reader.read();
            if (next.done) ctl.close(); else ctl.enqueue(next.value);
          },
          cancel: (why) => reader?.cancel(why),
        });
      },
    });
  }
  return out;
}
