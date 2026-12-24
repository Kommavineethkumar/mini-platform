// Go through photos (Labs, `labsPhotos`): what offers it (a row in the folder's menu, one quiet line under a folder of photos) and the
// view it opens. With the switch off neither exists and nothing is read.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { contentHash } from "../core";
import { look } from "../copies/useCopies";
import { labSwitchOn, useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { steps, type Jobs } from "../pick/useJobs";
import { folders as disk } from "../pick/made";
import { MANY, photosHere, photosOf, type Listed } from "./photo";
import type { Store } from "./PhotosView";
import { plural } from "./plan";
import { runFinal, undoFinal } from "./run";

export const PHOTOS_KEY = "labsPhotos";
const PhotosView = lazyPanel(() => import("./PhotosView").then((m) => m.PhotosView));

export interface PhotosNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open folder's own rows. */
  entries: readonly Listed[];
  /** The one job over many items that Files runs at a time, with its progress and its Undo under the list. */
  jobs: Jobs;
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  /** Go to a folder the job made. */
  show: (path: string) => void;
}
const storeFor = (folder: string, workspace: string | undefined): Store => {
  const key = `photos:${contentHash(folder)}`;
  return {
    get: () => mini.kv.get(key, workspace), set: async (value) => { await mini.kv.set(key, value, workspace); },
    size: () => mini.kv.get<number>("photos.row"), setSize: async (index) => { await mini.kv.set("photos.row", index); },
  };
};

export function usePhotos(needs: PhotosNeeds): { rows: MoreRow[]; offer: ComponentChildren; layer: ComponentChildren } {
  const on = useLabSwitch(PHOTOS_KEY), { folder, workspace, entries, jobs } = needs;
  const [open, setOpen] = useState<{ folder: string; workspace: string | undefined; store: Store }>();
  const here = useMemo(() => on ? photosHere(entries) : 0, [on, entries]);
  // It shows one folder: another one, or another workspace, closes it.
  const mine = on && open && open.workspace === workspace && open.folder === folder ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);
  const photos = useMemo(() => mine ? photosOf(entries) : [], [mine, entries]);
  if (!on || !labSwitchOn(PHOTOS_KEY)) return { rows: [], offer: null, layer: null };
  const show = () => setOpen({ folder, workspace, store: storeFor(folder, workspace) });
  return {
    rows: here ? [{ key: "photos", label: "Look through photos", icon: "image", onSelect: show }] : [],
    offer: here >= MANY && !jobs.running ? <p class="tidy-offer">{plural(here, "photo")} here. <Button size="sm" kind="ghost" onClick={show}>Look through photos</Button></p> : null,
    layer: mine && <PhotosView key={mine.folder} folder={mine.folder} photos={photos} there={entries} store={mine.store} busy={!!jobs.running} onClose={() => setOpen(undefined)} onFinish={(final) => {
      if (!needs.available() || jobs.running) return "Files is busy with another change. Try again in a moment.";
      let made: string | undefined;
      const { to } = final;
      setOpen(undefined);
      jobs.start({
        owner: PHOTOS_KEY, kind: final.way, total: final.files.length,
        run: async (watch) => { const ran = await runFinal(final, steps, disk, look, watch); made = ran.made; return ran.result; },
        back: (job, watch) => undoFinal(job, made, steps, disk, watch),
        ...(to === undefined ? {} : { show: () => needs.show(to) }),
      });
      return undefined;
    }} />,
  };
}
