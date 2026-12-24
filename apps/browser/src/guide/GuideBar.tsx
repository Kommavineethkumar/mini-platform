// Make a how-to guide (Labs, `labsGuide`): the bar above the page while a guide is being made. It stands beside the page, never over it, and
// only with the tab the guide is made in: while it does not show, nothing is heard.
import { useState } from "preact/hooks";
import { Button, Dialog, IconButton } from "@mini/kit";
import { pages } from "../pages";
import { activeTab } from "../state";
import { drop, finishGuide, guide, pauseGuide, pressesIn, resumeGuide } from "./live";
import { MAX_STEPS } from "./steps";
import "./guide.css";

export const steps = (n: number): string => `${n} ${n === 1 ? "step" : "steps"}`;

export function GuideBar() {
  const g = guide.value, tab = activeTab.value, [asking, setAsking] = useState(false);
  if (!g || g.phase === "edit" || !tab || g.tabId !== tab.id) return null;
  const paused = g.phase === "paused", any = pressesIn(g) > 0, full = g.did.length >= MAX_STEPS, last = g.did.at(-1)?.text ?? "";
  const says = pages.value[tab.id]?.failed ? "" : full ? "That is the most a guide can hold." : paused ? "What you do now is not in the guide." : any ? last : "Do it as you always do. What you type is never kept.";
  return (
    <section class="gd-rec" aria-label="Making a how-to guide">
      <span class="gd-dot" data-paused={paused ? "" : undefined} aria-hidden="true" />
      <strong class="gd-rec-t">{paused ? "Paused" : "Making a guide"}</strong>
      <span class="gd-rec-n">{steps(g.did.length)}</span>
      <span class="gd-rec-say" role="status" title={says}>{says}</span>
      <div class="gd-rec-acts">
        {paused ? <Button size="sm" icon="play" onClick={resumeGuide}>Go on</Button> : <Button size="sm" icon="pause" onClick={pauseGuide}>Pause</Button>}
        <Button size="sm" kind="primary" disabled={!any} title={any ? undefined : "Do the first step on the page"} onClick={() => void finishGuide()}>Finish</Button>
        <IconButton icon="x" label="Stop and drop this guide" onClick={() => { if (any) setAsking(true); else drop(); }} />
      </div>
      {asking && (
        <Dialog alert width={380} title={`Drop this guide with ${steps(g.did.length)}?`} onClose={() => setAsking(false)}
          footer={<><Button onClick={() => setAsking(false)}>Keep making it</Button><Button kind="danger" onClick={() => { setAsking(false); drop(); }}>Drop the guide</Button></>}>
          <p class="gd-ask">The steps and their pictures are only here. They are gone once you drop them.</p>
        </Dialog>
      )}
    </section>
  );
}
