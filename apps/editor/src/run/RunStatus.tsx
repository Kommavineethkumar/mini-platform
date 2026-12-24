// Run and fix (Labs, `labsRun`) in the status bar: "Run…" at rest, then how the run goes, in words. A press opens the list to pick
// from, or the results once there are any. A leaf of its own, so a second passing never draws the Editor again.
import { useEffect, useReducer } from "preact/hooks";
import { mini } from "@mini/sdk";
import { formatShortcut, Icon } from "@mini/kit";
import type { Desk } from "./desk";
import type { Run } from "./useRun";
import { lazyModule } from "../lazy";
import "./run.css";

const LazyRunning = lazyModule(() => import("./RunViews").then((m) => m.RunLine));

/** The desk's state, followed. */
export function useDesk(desk: Desk): ReturnType<Desk["state"]> {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { draw(undefined); return desk.subscribe(() => draw(undefined)); }, [desk]);
  return desk.state();
}

/** Draws again every second while `on` and the Editor is looked at. */
export function useSeconds(on: boolean): void {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const look = (seen: boolean) => { clearInterval(timer); timer = undefined; if (seen) { tick(undefined); timer = setInterval(() => tick(undefined), 1000); } };
    look(true);
    const off = mini.onActive?.(look);
    return () => { clearInterval(timer); off?.(); };
  }, [on]);
}

/** `held`: the last run is one of Terminal's, and it has the one place for a run in the bar (../runerrors). `counted`: its errors are in the one count there (../checks). */
export function RunStatus({ run, held = false, counted = false }: { run: Run; held?: boolean; counted?: boolean }) {
  if (!run.on) return null;
  return <>
    {held ? null : run.desk ? <WithDesk run={run} desk={run.desk} counted={counted} /> : <RunButton run={run} />}
    <span class="ed-problem-said" role="status">{run.said ?? ""}</span>
  </>;
}
const WithDesk = ({ run, desk, counted }: { run: Run; desk: Desk; counted: boolean }) => (useDesk(desk).phase === "idle" ? <RunButton run={run} /> : <LazyRunning run={run} desk={desk} counted={counted} />);
const RunButton = ({ run }: { run: Run }) => (
  <button type="button" class="sb ed-run" title={`Run one of this project's commands (${formatShortcut("Shift+F9")})`} aria-expanded={run.picker} aria-haspopup="dialog" onClick={run.picker ? run.closePicker : run.openPicker}><Icon name="play" size={10} />Run…</button>
);
