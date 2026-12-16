// A small live preview of the page the agent is working on in the background, like Aside's. While a run acts in its own
// Browser tab (which stays behind the person's tab), the card shows the page title, the site, and a live picture taken
// from that tab every few seconds. "Show" brings that tab up in Browser beside the chat; "Stop" stops the run, the same
// stop as the composer's. The × hides the card for this run only. The card is always available; with Labs › Porthole on,
// the Porthole card shows the same picture instead, so this card stays out of the way.
import { Button, Icon, IconButton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { Run } from "../core/types";
import { openView } from "./common";
import type { Controller, UiState } from "./controller";
import { usePeek } from "./Porthole";
import { hostOf, isLive, phaseOf, placeOf, statusLine } from "./portholeModel";

/** The live run whose most recent place is a Browser tab of its own, or undefined. Sub-runs are left to their parent. */
export function browserRun(s: UiState): Run | undefined {
  const id = s.session.runId;
  const run = id ? s.runs?.[id] : undefined;
  if (!run || run.parentRunId || !isLive(phaseOf(run))) return undefined;
  const place = placeOf(run);
  return place?.app === "browser" && place.tabId ? run : undefined;
}

export function BrowserPeek({ c, s }: { c: Controller; s: UiState }) {
  const run = browserRun(s);
  const [hidden, setHidden] = useState<string | undefined>(undefined);
  const [stopping, setStopping] = useState(false);
  useEffect(() => setStopping(false), [run?.id]);
  if (!run || hidden === run.id) return null;
  return <PeekCard c={c} s={s} run={run} stopping={stopping} onStop={() => { setStopping(true); c.stop(); }} onHide={() => setHidden(run.id)} />;
}

function PeekCard({ c, s, run, stopping, onStop, onHide }: { c: Controller; s: UiState; run: Run; stopping: boolean; onStop: () => void; onHide: () => void }) {
  const place = placeOf(run);
  const frames = usePeek(c, s, run, true);
  const src = frames[frames.length - 1]?.src;
  const title = place?.title || place?.label || "A web page";
  const host = hostOf(place?.url);
  const show = () => openView(c, { app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: place?.tabId } });
  return (
    <section class="bpeek" aria-label="The page the agent is working on">
      <header class="bpeek-head">
        <span class="bpeek-dot" aria-hidden="true" />
        <span class="bpeek-title">
          <b title={title}>{title}</b>
          {host && <span class="bpeek-host">{host}</span>}
        </span>
        <IconButton icon="x" size={12} label="Hide the preview for this task" onClick={onHide} />
      </header>
      <button type="button" class={`bpeek-glass${src ? " pic" : ""}`} onClick={show} aria-label={`Show ${title} in Browser`}>
        {src ? <img src={src} alt="" /> : (
          <span class="bpeek-wait" aria-hidden="true">
            <Icon name="globe" size={18} />
            <span>Opening the page…</span>
          </span>
        )}
      </button>
      <footer class="bpeek-foot">
        <span class="bpeek-status" role="status">{stopping ? "Stopping…" : statusLine(run)}</span>
        <Button size="sm" kind="ghost" icon="popout" onClick={show}>Show</Button>
        <Button size="sm" kind="danger" icon="stop" disabled={stopping} label={`Stop: ${run.title || "the task"}`} onClick={onStop}>
          {stopping ? "Stopping…" : "Stop"}
        </Button>
      </footer>
    </section>
  );
}
