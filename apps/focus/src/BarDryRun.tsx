// "The bar knows the pane", a dry run in the Focus pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is open
// over Focus and the person arrows onto starting, pausing, resuming, finishing or cancelling a block, what it would do is
// drawn in the pane before anything runs: the timer card it touches is outlined, a block that would start shows its length
// on the dial, and a strip along the bottom of the pane (the bar covers the top) says what would happen and what is kept.
// Only drawn: nothing here can be pressed, nothing is read, written or stored, and the drawing goes when the shell says so
// (the row moved, the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { dryCaption, dryDetail, dryUndo, focusDryRun, type DryAsk, type FocusDryContext, type FocusDryRun } from "./barPreview";

/** The part of `mini.bar` Focus uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => FocusDryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar): FocusDryRun | null {
  const [run, setRun] = useState<FocusDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = focusDryRun(req, held.current());
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

/** The strip along the bottom of the pane: what would happen, then the times and what is kept, then whether Undo can take it back. */
export function BarDryRunView({ run, timeOf }: { run: FocusDryRun; timeOf: (ms: number) => string }) {
  return (
    <div class="bar-dry" data-dry={run.kind}>
      <div class="bar-dry-cap"><span class="bar-dry-tag">Preview</span><span class="bar-dry-what">{dryCaption(run)}. Nothing has run yet.</span></div>
      <div class="bar-dry-sub">{dryDetail(run, timeOf)}</div>
      {dryUndo(run) && <div class="bar-dry-sub bar-dry-undo">{dryUndo(run)}</div>}
    </div>
  );
}

/** A time of day as the person reads it. */
export const timeOfDay = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
