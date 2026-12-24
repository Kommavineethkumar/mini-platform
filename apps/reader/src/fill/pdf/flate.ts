// Fill in and sign: a PDF's compressed parts, with what the browser has (`CompressionStream`), and the row filters its tables use.

/** The most one part may open to: a page's words or a file's own list of objects is far smaller. */
const MAX_OUT = 64 * 1024 * 1024;

async function through(data: Uint8Array, by: TransformStream): Promise<Uint8Array> {
  const parts: Uint8Array[] = [], reader = by.readable.getReader(), writer = by.writable.getWriter();
  let size = 0;
  writer.write(data).catch(() => {});
  writer.close().catch(() => {});
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += (value as Uint8Array).length;
      if (size > MAX_OUT) throw new Error("too large");
      parts.push(value as Uint8Array);
    }
  } catch (e) {
    // Many files leave a stray line end after the last byte, which the browser refuses only once everything is out.
    if (!parts.length || size > MAX_OUT) throw e;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const inflate = (data: Uint8Array): Promise<Uint8Array> => through(data, new DecompressionStream("deflate"));
export const deflate = (data: Uint8Array): Promise<Uint8Array> => through(data, new CompressionStream("deflate"));

/** Undoes the PNG row filters (`/Predictor` 10 to 15). */
export function unpredict(data: Uint8Array, columns: number, colors = 1, bits = 8): Uint8Array {
  const bpp = Math.max(1, (colors * bits) >> 3), row = Math.ceil((columns * colors * bits) / 8), rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const type = data[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
    for (let x = 0; x < row; x++) {
      const left = x >= bpp ? out[to + x - bpp] as number : 0, up = y ? out[to + x - row] as number : 0, corner = y && x >= bpp ? out[to + x - row - bpp] as number : 0;
      let add = 0;
      if (type === 1) add = left;
      else if (type === 2) add = up;
      else if (type === 3) add = (left + up) >> 1;
      else if (type === 4) { const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner); add = a <= b && a <= c ? left : b <= c ? up : corner; }
      out[to + x] = ((data[from + x] as number) + add) & 255;
    }
  }
  return out;
}
