// Quick look and details (Labs): one file read through for its checksum, a piece at a time, with a rest between the parts so that
// Files keeps answering.
import { openBytes, Problem } from "../kinds/read";
import { startSum, type SumKind } from "./sums";

/** Read at once, and worked on before the view gets a turn. */
const PIECE = 4 * 1024 * 1024, TURN = 1024 * 1024;
const rest = () => new Promise<void>((ok) => { setTimeout(ok, 0); });

export async function sumFile(path: string, size: number, kind: SumKind, workspace: string | undefined, signal: AbortSignal, progress: (share: number) => void): Promise<string> {
  const { piece } = openBytes(path, workspace), sum = startSum(kind);
  let at = 0, stamp: string | undefined;
  while (at < size) {
    const got = await piece(at, Math.min(PIECE, size - at), signal);
    if (!got.bytes.length || (at && got.stamp !== stamp)) throw new Problem("The file changed while it was being read. Try again.", true);
    stamp = got.stamp;
    for (let from = 0; from < got.bytes.length; from += TURN) { signal.throwIfAborted(); sum.add(got.bytes.subarray(from, from + TURN)); await rest(); }
    at += got.bytes.length;
    progress(at / size);
  }
  // It has grown since the folder was listed: the sum of its beginning would be the sum of nothing that is there.
  if ((await piece(size, 1, signal)).bytes.length) throw new Problem("The file changed while it was being read. Try again.", true);
  return sum.done();
}
