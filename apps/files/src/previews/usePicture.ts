import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { PictureProblem, pictureQueue, readPicture, shrink } from "./bytes";

export type PictureState = { kind: "waiting" } | { kind: "ready"; url: string; measured: boolean } | { kind: "failed"; message: string; retry: boolean };
const WAITING: PictureState = { kind: "waiting" };

/**
 * A picture as a blob address, for as long as it is on screen: the address is taken back when the picture changes or goes away,
 * and a read that finishes after that is dropped. `path` null reads nothing. `small` waits its turn in the queue and keeps a
 * small copy. `turn` changes to read again. `held`: the picture's bytes, when it is not a file of the workspace (zip/).
 */
export function usePicture(path: string | null, size?: number, { small = false, turn = 0, held }: { small?: boolean; turn?: number; held?: { blob: Blob; measured: boolean } } = {}): [PictureState, () => void] {
  const [state, setState] = useState<PictureState>(WAITING);
  useEffect(() => {
    setState(WAITING);
    if (path === null) return;
    const workspace = mini.context?.workspace;
    let live = true, url = "";
    const run = async () => {
      if (!live) return;
      try {
        const read = held ?? await readPicture(path, size, workspace);
        const blob = small && live ? await shrink(read.blob).catch(() => read.blob) : read.blob;
        if (!live) return;
        url = URL.createObjectURL(blob);
        setState({ kind: "ready", url, measured: read.measured });
      } catch (e) {
        if (live) setState({ kind: "failed", message: e instanceof PictureProblem ? e.message : "Files could not show it.", retry: e instanceof PictureProblem && e.retry });
      }
    };
    const takeBack = small ? pictureQueue.add(run) : undefined;
    if (!small) void run();
    return () => { live = false; takeBack?.(); if (url) URL.revokeObjectURL(url); };
  }, [path, size, small, turn, held]);
  /** The bytes came, but the browser could not draw them. */
  const undrawable = () => setState((s) => s.kind === "ready" ? { kind: "failed", message: "The file may be damaged, or in a format Mini can't draw.", retry: false } : s);
  return [state, undrawable];
}
