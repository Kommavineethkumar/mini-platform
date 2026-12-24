// Labs: X-ray, hold to see (browse.html#xray). With the switch on, every page the engine draws in place is armed so that
// holding Option (Alt) on it, with no other key, outlines what the page loads from other sites until the key is let go.
// The engine's page layer does the holding (CONTRACT § 3.1.1 `overlay` `xrayHold`): nothing goes back and forth while a
// key is held, and each new document is armed again when the Browser sees it load. Off, every open page is disarmed.
import { effect, untracked } from "@preact/signals";
import { pages, type PageInfo } from "./pages";
import { settings } from "./state";
import { wv } from "./webview";

let stopHold: (() => void) | undefined;

interface Visit {
  tabId: string;
  loading: boolean;
  start?: number;
  completion?: number;
}
interface Lane {
  running: boolean;
  pending: boolean[];
}

function visits(all: Record<string, PageInfo>): Map<string, Visit> {
  const out = new Map<string, Visit>();
  for (const [tabId, p] of Object.entries(all)) {
    if (p.wvId && !out.has(p.wvId)) out.set(p.wvId, { tabId, loading: p.loading, start: p.loadStart, completion: p.loadCompletion });
  }
  return out;
}

/**
 * Arm the Browser's observed pages, not its raw engine events. A fast new document may load before create returns its ID:
 * pages.ts buffers that event and replays it to its own handler after installing the mapping. Only the page projection sees
 * both the new mapping and the accepted completion (also adoption and the load-list catch-up).
 */
export function startXrayHold(): void {
  if (stopHold) return;
  let stopped = false;
  let armed = false;
  let current = new Map<string, Visit>();
  const lanes = new Map<string, Lane>();

  const drain = async (id: string, lane: Lane) => {
    if (lane.running) return;
    lane.running = true;
    try {
      while (!stopped && current.has(id) && lane.pending.length) {
        const on = lane.pending.shift();
        if (on === undefined) break;
        try { await untracked(() => wv.overlay(id, { xrayHold: on })); } catch { /* page or engine already gone */ }
      }
    } finally {
      lane.running = false;
      if (lanes.get(id) === lane) lanes.delete(id);
    }
  };

  const request = (id: string, on: boolean) => {
    let lane = lanes.get(id);
    if (!lane) { lane = { running: false, pending: [] }; lanes.set(id, lane); }
    // A newer arm can replace an unsent arm, but not a disarm: an observed Off then On must end the old hold first.
    // Send them in order even if an earlier engine call is still settling. No stale completion changes current intent.
    lane.pending = on && lane.pending.includes(false) ? [false, true] : [on];
    void drain(id, lane);
  };

  const stop = effect(() => {
    const on = settings.value.labsXray === true;
    const previous = current;
    current = visits(pages.value);
    const changed = on !== armed;
    armed = on;

    // A transferred/closed ID no longer belongs to this view. Never dispatch queued work to its former mapping.
    for (const [id, lane] of lanes) if (!current.has(id)) lane.pending = [];
    for (const [id, visit] of current) {
      const before = previous.get(id);
      const newMapping = !before || before.tabId !== visit.tabId;
      const settled = !visit.loading && !!before && (before.loading || before.start !== visit.start || before.completion !== visit.completion);
      if (changed || (on && (newMapping || settled))) request(id, on);
      // If a view was retired and readopted while its old arm was in flight, an observed Off still wins. Ordinary
      // new Off pages have no lane here and don't cause page-agent calls.
      else if (!on && newMapping && lanes.has(id)) request(id, false);
    }
  });
  stopHold = () => { stopped = true; stop(); current.clear(); for (const lane of lanes.values()) lane.pending = []; };
}

/** Tests: stop watching before starting over. */
export function resetXrayHoldForTests(): void { stopHold?.(); stopHold = undefined; }
