// "The bar knows the pane", a dry run in the Agent pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is
// open over the Agent and the person arrows onto stopping, pausing, resuming or steering a run, starting a new chat or
// forking one, what it would do is drawn in a strip along the bottom of the pane (the bar covers the top): which run or
// chat it takes, what is kept and the catch. Only drawn: nothing here can be pressed, nothing is read, written or stored,
// and the drawing goes when the shell says so (the row moved, the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { agentDryContext, agentDryRun, type AgentDryRun, type AgentDryState, type DryAsk } from "./barPreview";

/** The part of `mini.bar` the Agent uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** The dry run to draw now, worked out from the view's state when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => AgentDryState, bar: BarLike | undefined): AgentDryRun | null {
  const [run, setRun] = useState<AgentDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = agentDryRun(req, agentDryContext(held.current()));
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

/** The strip along the bottom of the pane: what would happen, then which run or chat, what is kept, and a steer's message. */
export function BarDryRunView({ run }: { run: AgentDryRun }) {
  return (
    <div class="ag-bar-dry" data-dry={run.kind} data-refused={run.refused ? "true" : undefined}>
      <div class="ag-bar-dry-cap"><span class="ag-bar-dry-tag">Preview</span><span class="ag-bar-dry-what">{run.caption}. Nothing has run yet.</span></div>
      {run.detail.map((line) => <div key={line} class="ag-bar-dry-sub">{line}</div>)}
      {run.quote && <blockquote class="ag-bar-dry-quote">{run.quote}</blockquote>}
    </div>
  );
}

/** The Agent's dry run, mounted once in a view that holds the controller (the chat and the side panel). */
export function AgentBarDryRun({ c }: { c: { state: AgentDryState; mini: unknown } }) {
  const bar = (c.mini as { bar?: BarLike } | undefined)?.bar;
  const run = useBarDryRun(() => c.state, bar);
  return run ? <BarDryRunView run={run} /> : null;
}
