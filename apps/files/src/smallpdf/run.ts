// Make a PDF smaller (Labs): the copies, saved as one job like the others over files: progress, Stop, one Undo.
import type { JobResult, JobWatch } from "../pick/job";
import type { Pieces } from "../pdfpages/pdf/objects";
import { parentPath } from "../policy";
import { plural, roughly } from "../sendready/plan";
import { megabytes, smallerName } from "./plan";

export interface Making { path: string; size: number; /** One file, or several where one can't be small enough. */ make: (go: () => boolean, far: (share: number) => void) => Promise<{ pieces: Pieces; pages: number }[]> }
export interface SaveDisk {
  /** Writes it under this name or the next free one, and answers where it is. */
  save: (folder: string, name: string, pieces: Pieces, pages: number, go: () => boolean, far: (share: number) => void) => Promise<string>;
  /** Takes back a file this job made. */
  drop: (path: string) => Promise<unknown>;
}

/** `limit`: what each part stays under, for the words. */
export async function runSmaller(items: readonly Making[], disk: SaveDisk, watch: JobWatch, limit: number): Promise<JobResult> {
  const result: JobResult = { kind: "copy", total: items.length, done: [], failed: [], stopped: false };
  let before = 0, after = 0, parts = 0;
  for (const [i, item] of items.entries()) {
    if (!watch.go()) { result.stopped = true; break; }
    const far = (share: number) => watch.progress(i, (i + share) / items.length), folder = parentPath(item.path), made: string[] = [];
    far(0);
    try {
      const outputs = await item.make(watch.go, (share) => far(share * 0.6));
      let size = 0;
      for (const [k, { pieces, pages }] of outputs.entries()) {
        made.push(await disk.save(folder, smallerName(item.path, outputs.length > 1 ? { at: k + 1, of: outputs.length } : undefined), pieces, pages, watch.go, (share) => far(0.6 + ((k + share) / outputs.length) * 0.4)));
        size += pieces.length;
      }
      for (const to of made) result.done.push({ from: item.path, to });
      before += item.size; after += size;
      if (outputs.length > 1) parts++;
    } catch (error) {
      // Some of the parts would look like all of them.
      for (const to of made) await disk.drop(to).catch(() => {});
      if (!watch.go()) { result.stopped = true; break; }
      result.failed.push({ path: item.path, why: watch.words(error) });
    }
  }
  watch.progress(items.length, 1);
  const files = result.done.length, [first] = result.done;
  // `total` counts files, and one PDF may have become several.
  result.total = files + result.failed.length;
  if (first) {
    result.ready = { before, after, show: files === 1 ? first.to : parentPath(first.to) };
    if (files > 1) result.said = `${parts && items.length === 1 ? `Made ${files} files under ${megabytes(limit)} each, beside the original.` : `Made ${files} smaller copies beside the originals. ${roughly(before)} became ${roughly(after)}.`}${result.stopped ? " Stopped before the rest." : ""}`;
  } else result.said = result.stopped ? "Stopped. No copy was made." : "No copy was made.";
  if (result.failed.length) result.missed = `${plural(result.failed.length, "PDF")} ${result.failed.length === 1 ? "has" : "have"} no smaller copy`;
  return result;
}
