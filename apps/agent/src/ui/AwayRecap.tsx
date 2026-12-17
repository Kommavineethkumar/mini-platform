// Labs: While you were away (app setting `labsAwayRecap`, off by default; Settings › Labs). A live run's view that was
// hidden for a while (another app in front, the panel parked, the window in the background) comes back with one card on
// what the run did meanwhile: where it stands now, the new steps, and what else moved. "Got it" puts the card away. The
// pure part is awayRecapModel.ts; nothing is stored or sent.
import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Run } from "../core/types";
import { type AwayRecap, type AwaySnapshot, awayRecap, awayRecapOn, awaySnapshot, awayWords, stepWord } from "./awayRecapModel";
import type { Controller } from "./controller";

type MiniLike = {
  settings?: Record<string, unknown>;
  on?: (ev: string, fn: (v: unknown) => void) => unknown;
  onActive?: (fn: (active: boolean) => void) => unknown;
};
const miniOf = (c: Controller): MiniLike | undefined => (c as Partial<Controller>).mini as MiniLike | undefined;

/** How long after the view comes back the card keeps catching up with the run before it holds still. */
export const SETTLE_MS = 3000;

/** The lab's switch, followed live (a fake controller in a test, or an older SDK, reads as off). */
export function useAwayRecap(c: Controller): boolean {
  const mini = miniOf(c);
  const [on, setOn] = useState(() => awayRecapOn(mini?.settings));
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setOn(awayRecapOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return on;
}

const isLive = (r: Run) => r.status === "running" || r.status === "waiting";

/** Calls `fn` when the view is shown or hidden: the SDK's onActive, or the page's visibility where a host lacks it. */
function onViewActive(c: Controller, fn: (active: boolean) => void): () => void {
  const mini = miniOf(c);
  if (typeof mini?.onActive === "function") {
    const off = mini.onActive(fn);
    return typeof off === "function" ? off as () => void : () => {};
  }
  const vis = () => fn(typeof c.isViewVisible === "function" ? c.isViewVisible() : !document.hidden);
  document.addEventListener("visibilitychange", vis);
  return () => document.removeEventListener("visibilitychange", vis);
}

/** The card itself, for a recap already read (tests, and the live card below). */
export function AwayCard({ recap, onDone }: { recap: AwayRecap; onDone: () => void }) {
  return (
    <section class="away" data-waiting={recap.waiting ? "" : undefined} aria-label={awayWords(recap)}>
      <div class="away-head">
        <span class="cap">While you were away</span>
        <span class="away-for muted num">{recap.away}</span>
      </div>
      <p class="away-now">{recap.head}</p>
      {recap.rows.length > 0 && (
        <ul class="away-steps">
          {recap.rows.map((r) => (
            <li key={r.id} data-status={r.status}>
              <span class="away-dot" aria-hidden="true" />
              <span class="away-title">{r.title}</span>
              {stepWord(r.status) && <span class="away-st muted">{stepWord(r.status)}</span>}
            </li>
          ))}
          {recap.more > 0 && <li class="away-more muted">and {recap.more} more {recap.more === 1 ? "step" : "steps"}</li>}
        </ul>
      )}
      {recap.extras.length > 0 && <p class="away-extras muted">{recap.extras.join(" · ")}</p>}
      <div class="away-foot"><Button size="sm" onClick={onDone}>Got it</Button></div>
    </section>
  );
}

/** Watches the view and the run; shows the card when the view comes back to a run that moved while it was away. */
export function AwayRecapCard({ c, run, now }: { c: Controller; run: Run; now?: () => number }) {
  const clock = now ?? Date.now;
  const [snap, setSnap] = useState<AwaySnapshot | null>(null);
  const [back, setBack] = useState<number | null>(null);
  // undefined: still catching up; null: settled with nothing to say.
  const [held, setHeld] = useState<AwayRecap | null | undefined>(undefined);
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    setSnap(null); setBack(null); setHeld(undefined);
    return onViewActive(c, (active) => {
      const r = runRef.current;
      if (!active) {
        if (isLive(r)) { setSnap(awaySnapshot(r, clock())); setBack(null); setHeld(undefined); }
        return;
      }
      setBack((b) => b ?? clock());
    });
  }, [c, run.id]);

  // Once back, follow the run's catch-up read for a moment, then hold the card still so later steps are not "away".
  useEffect(() => {
    if (!snap || back === null) return;
    const t = setTimeout(() => setHeld(awayRecap(snap, runRef.current, back)), SETTLE_MS);
    return () => clearTimeout(t);
  }, [snap, back]);

  if (!snap || back === null) return null;
  const recap = held === undefined ? awayRecap(snap, run, back) : held;
  if (!recap) return null;
  return <AwayCard recap={recap} onDone={() => { setSnap(null); setBack(null); setHeld(undefined); }} />;
}
