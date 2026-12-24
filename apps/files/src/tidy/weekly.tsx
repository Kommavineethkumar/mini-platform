// "Do this every week?" once a folder was tidied here by hand: one quiet line under the list, beside the Undo of that tidy. It is
// offered once (@mini/sdk/recipe-offer) and only when Mini's recipe "Tidy a folder" would do the same: by kind or by month, with
// nothing renamed or left out. Its button hands the folder's place to Recipes, which opens a routine to look over; nothing is
// saved, and nothing moves by itself, until the person saves it there.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { OfferLine } from "@mini/kit";
import { mini } from "@mini/sdk";
import { asRoutine, offerUsed, takeOffer } from "@mini/sdk/recipe-offer";
import type { SendResult } from "../core";
import type { JobResult } from "../pick/job";
import type { Jobs } from "../pick/useJobs";
import { RUN_ON_INTENT, runOn, type RunOn } from "../runOn";
import type { TidyHow } from "./TidySheet";

export const WEEKLY_PLACE = "files.tidy";
/** The recipe's word for a way to tidy; it has none for "by name". */
const BY: Partial<Record<TidyHow["way"], string>> = { kind: "Kind", month: "Month" };

export type WeeklySend = (req: { intent: string; data: RunOn }) => Promise<SendResult | null>;
export const weeklyData = (folder: string, by: string): RunOn => {
  const it = runOn("folder", folder);
  return { ...it, recipeId: "tidy-folder", inputs: { by }, routine: asRoutine({ label: `Tidy ${it.title}`.slice(0, 80) }) };
};

export interface Weekly {
  /** Told of each tidy as it ends; gives the result back. */
  done: (result: JobResult, folder: string, how: TidyHow) => JobResult;
  line: ComponentChildren;
}

export function useWeekly(needs: { folder: string; workspace: string | undefined; jobs: Jobs; send: WeeklySend; list: () => HTMLElement | null }): Weekly {
  const last = useRef<{ result: JobResult; folder: string; by: string }>();
  const [offered, setOffered] = useState<{ result: JobResult; folder: string; by: string; workspace: string | undefined }>();
  const ended = needs.jobs.ended?.result, { folder, workspace } = needs;
  useEffect(() => {
    const it = last.current;
    // Files went where they were meant to, that folder is still on screen, and the tidy has not been undone.
    if (!it || it.result !== ended || it.folder !== folder || !ended.done.length || ended.failed.length || ended.stopped) return;
    last.current = undefined;
    void takeOffer(mini, WEEKLY_PLACE, folder).then((yes) => { if (yes) setOffered({ ...it, workspace }); });
  }, [ended, folder, workspace]);
  const shown = offered && offered.result === ended && offered.folder === folder && offered.workspace === workspace ? offered : undefined;
  const setUp = async (it: NonNullable<typeof shown>) => {
    // Mini says itself when nothing takes it; closed without a choice, the line is still there.
    const sent = await needs.send({ intent: RUN_ON_INTENT, data: weeklyData(it.folder, it.by) }).catch(() => { mini.ui.toastError("Files could not open Recipes. Try again."); return null; });
    if (!sent?.ok) return;
    setOffered((now) => (now === it ? undefined : now));
    void offerUsed(mini, WEEKLY_PLACE, it.folder);
  };
  return {
    done: (result, at, how) => {
      const by = BY[how.way];
      last.current = by && how.asPlanned ? { result, folder: at, by } : undefined;
      return result;
    },
    line: shown && <OfferLine onAct={() => void setUp(shown)} onNotNow={() => setOffered(undefined)} returnFocus={needs.list}>Do this every week?</OfferLine>,
  };
}
