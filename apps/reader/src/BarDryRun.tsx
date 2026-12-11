// "The bar knows the pane", a dry run in the Reader pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is
// open over the Reader and the person arrows onto going to a page, opening a PDF, searching it, switching the view,
// forgetting a recent PDF or saving reading preferences, what it would do is drawn in a strip along the bottom of the pane
// (the bar covers the top): where it would land and what is on that page, the first matches, what is kept and the catch.
// Only drawn: nothing here can be pressed, nothing is read, opened, written or stored, and the drawing goes when the shell
// says so (the row moved, the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { readerDryRun, type DryAsk, type ReaderDryContext, type ReaderDryRun } from "./barPreview";

/** The part of `mini.bar` the Reader uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => ReaderDryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar): ReaderDryRun | null {
  const [run, setRun] = useState<ReaderDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = readerDryRun(req, held.current());
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

/** The strip along the bottom of the pane: what would happen, then where, what is kept and the first matches. */
export function BarDryRunView({ run }: { run: ReaderDryRun }) {
  return (
    <div class="bar-dry" data-dry={run.kind} data-refused={run.refused ? "true" : undefined}>
      <div class="bar-dry-cap"><span class="bar-dry-tag">Preview</span><span class="bar-dry-what">{run.caption}. Nothing has run yet.</span></div>
      {run.detail.map((line) => <div key={line} class="bar-dry-sub">{line}</div>)}
      {run.hits.length > 0 && (
        <ol class="bar-dry-hits">
          {run.hits.map((h) => <li class="bar-dry-hit" key={`${h.page}:${h.snippet}`}><span class="bar-dry-page">Page {h.label && h.label !== String(h.page) ? h.label : h.page}</span><span class="bar-dry-snip">{h.snippet}</span></li>)}
        </ol>
      )}
    </div>
  );
}
