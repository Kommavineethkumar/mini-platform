// Quick look and details (Labs): a picture file as a blob address. The last few stay read, so going back and forth shows at once.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { PictureProblem, pictureQueue, readPicture, shrink } from "../previews/bytes";
import { idOf } from "./useFacts";
import type { LookItem } from "./item";

type Read = Awaited<ReturnType<typeof readPicture>>;
const KEEP = { whole: 6, small: 80 }, kept = { whole: new Map<string, Promise<Read>>(), small: new Map<string, Promise<Read>>() };
function keeping(where: "whole" | "small", key: string, read: () => Promise<Read>): Promise<Read> {
  const all = kept[where], was = all.get(key);
  if (was) { all.delete(key); all.set(key, was); return was; }
  const next = read();
  next.catch(() => { if (all.get(key) === next) all.delete(key); });
  all.set(key, next);
  if (all.size > KEEP[where]) for (const oldest of all.keys()) { all.delete(oldest); break; }
  return next;
}
const whole = (item: LookItem, workspace: string | undefined) => keeping("whole", `${workspace ?? ""}\n${idOf(item)}`, () => readPicture(item.path, item.size, workspace));
/** Read ahead, for the picture that comes next. */
export const readAhead = (item: LookItem): void => { void whole(item, mini.context?.workspace).catch(() => {}); };

export type Pic = { kind: "waiting" } | { kind: "ready"; url: string; measured: boolean } | { kind: "failed"; message: string; retry: boolean };
export function usePic(item: LookItem | undefined, { small = false, turn = 0 }: { small?: boolean; turn?: number } = {}): Pic {
  const id = item ? `${idOf(item)}\n${turn}` : "", [got, setGot] = useState<{ id: string; pic: Pic }>();
  useEffect(() => {
    if (!item) return;
    let live = true, url = "";
    const workspace = mini.context?.workspace;
    const run = async () => {
      if (!live) return;
      try {
        const read = small ? await keeping("small", `${workspace ?? ""}\n${idOf(item)}`, async () => { const { blob, measured } = await readPicture(item.path, item.size, workspace); return { blob: await shrink(blob).catch(() => blob), measured }; }) : await whole(item, workspace);
        if (!live) return;
        url = URL.createObjectURL(read.blob);
        setGot({ id, pic: { kind: "ready", url, measured: read.measured } });
      } catch (e) { if (live) setGot({ id, pic: { kind: "failed", message: e instanceof PictureProblem ? e.message : "Files could not show it.", retry: e instanceof PictureProblem && e.retry } }); }
    };
    const back = small ? pictureQueue.add(run) : undefined;
    if (!small) void run();
    return () => { live = false; back?.(); if (url) URL.revokeObjectURL(url); };
  }, [id, small]);
  return got?.id === id ? got.pic : { kind: "waiting" };
}
