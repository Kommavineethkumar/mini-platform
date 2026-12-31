// What the picture preview and the Pictures grid need to know about a file, and a small queue. Pure: no imports.

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", svg: "image/svg+xml",
};
/** The host reads at most this much of one file at a time, and small pictures (a grid, a cover) are made of files up to it. */
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
/** One picture opened by itself is read in pieces: a camera's photo is often over 10 MB. */
export const MAX_OPEN_BYTES = 80 * 1024 * 1024;

const extension = (path: string): string => /\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? "";
export const pictureMime = (path: string): string | undefined => MIME[extension(path)];
/** "PNG", "JPEG": the format in the quiet line. */
export const formatWord = (path: string): string => { const e = extension(path); return e === "jpg" ? "JPEG" : e === "webp" ? "WebP" : e.toUpperCase(); };

/** Whether an SVG says its own size. One that does not is drawn at whatever size the browser picks, which is not a fact about the file. */
export function svgSaysSize(text: string): boolean {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? "";
  return /\swidth\s*=\s*["']?\s*[\d.]+(px)?\s*["'\s>]/i.test(tag) && /\sheight\s*=\s*["']?\s*[\d.]+(px)?\s*["'\s>]/i.test(tag);
}

/** The one line over a picture: "1200 × 800 · PNG · 86.4 KB". The size in pixels joins once it is known. */
export const pictureLine = (path: string, bytes: string, dims?: { w: number; h: number }): string =>
  [dims && dims.w > 0 && dims.h > 0 ? `${dims.w.toLocaleString("en-US")} × ${dims.h.toLocaleString("en-US")}` : "", formatWord(path), bytes].filter(Boolean).join(" · ");

/** Where to scroll so the point pressed in the fitted picture (0 to 1 each way) stays in view at actual size. */
export const scrollTo = (at: number, full: number, view: number): number => Math.max(0, Math.min(full - view, at * full - view / 2));

/** A long name in two pieces: the first gives way with an ellipsis, the last (a few letters and the extension) always shows. */
export function splitName(name: string): [head: string, tail: string] {
  const chars = [...name];
  if (chars.length <= 12) return [name, ""];
  const ext = extension(name).length;
  const keep = Math.min(10, Math.max(4, ext + 4));
  return [chars.slice(0, -keep).join(""), chars.slice(-keep).join("")];
}

/** Runs jobs a few at a time, newest request last. `drop` forgets jobs that have not started; one that runs is left to finish. */
export function makeQueue(limit: number) {
  let running = 0;
  const waiting: (() => Promise<void>)[] = [];
  const next = () => {
    while (running < limit) {
      const job = waiting.shift();
      if (!job) return;
      running++;
      void job().catch(() => {}).finally(() => { running--; next(); });
    }
  };
  return {
    /** Returns the function that takes the job back while it waits. */
    add(job: () => Promise<void>): () => void {
      waiting.push(job);
      next();
      return () => { const i = waiting.indexOf(job); if (i >= 0) waiting.splice(i, 1); };
    },
    get running() { return running; },
    get waiting() { return waiting.length; },
  };
}
