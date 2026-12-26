// Visible hands (Labs, agent.html#hands; screen 05): above a page the Browser paints itself (an off-screen engine's canvas), a
// press target on the agent's cursor that pauses the run through the control bar's own Pause, a short fading trail of the
// cursor's last three targets, and after a grab a small hint by the cursor. The engine still draws the cursor, outline and label
// in the page (overlay.ts); this layer adds only what the person can press and the trail. Native pages sit above the Browser's
// own document, so nothing here would show there; Main only mounts it over off-screen pages. With `labsHands` off it is empty.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { frameHidden, onMotion, reducedMotion } from "@mini/kit";
import { pauseAgent } from "../agent";
import { HINT_MS, HINT_TEXT, TRAIL_FADE, grabOutcome, hintShown, trailShown, type HandsTarget } from "../core/hands";
import type { Tab } from "../core/types";
import { forgetGrab, grabbedAt, handsOn, handsTracks, markGrabbed, setGrabHandler } from "../hands";

/** Re-render when Mini's own motion setting changes, or the system's. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(reducedMotion);
  useEffect(() => {
    const again = () => setReduced(reducedMotion());
    const off = onMotion(again);
    let mq: MediaQueryList | undefined;
    try { mq = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined; } catch { mq = undefined; }
    mq?.addEventListener?.("change", again);
    return () => { off(); mq?.removeEventListener?.("change", again); };
  }, []);
  return reduced;
}

const px = (n: number) => `${Math.round(n)}px`;

function TrailMark({ t, i }: { t: HandsTarget; i: number }) {
  const opacity = TRAIL_FADE[i] ?? TRAIL_FADE[TRAIL_FADE.length - 1];
  if (t.box) return <div class="hands-trail box" style={{ left: px(t.box.x - 4), top: px(t.box.y - 4), width: px(t.box.w + 8), height: px(t.box.h + 8), opacity }} />;
  return <div class="hands-trail dot" style={{ left: px(t.x - 4), top: px(t.y - 4), opacity }} />;
}

/** Grab: pause the run the way the control bar's Pause does, then say so by the cursor. */
async function grabWithRetirement(tab: Tab, labsOn = handsOn.value): Promise<(() => void) | undefined> {
  if (grabOutcome({ labsOn, agent: tab.agent, control: tab.control, paused: tab.paused }) !== "pause") return undefined;
  const retire = markGrabbed(tab.id);
  await pauseAgent(tab.id);
  return retire;
}

export async function grabCursor(tab: Tab, labsOn = handsOn.value): Promise<boolean> {
  return (await grabWithRetirement(tab, labsOn)) !== undefined;
}

// A press on the cursor of a page the engine draws in place (native pages, `overlayGrab`) grabs the same way; the engine draws
// the hint there, so the record of this grab goes after the same moment, never a newer grab's record.
setGrabHandler(async (tab) => {
  const retire = await grabWithRetirement(tab);
  if (retire) setTimeout(retire, HINT_MS);
  return retire !== undefined;
});

export function HandsLayer({ tab, wvId, pauseActions }: { tab: Tab; wvId: string; pauseActions?: RefObject<HTMLDivElement> }) {
  const on = handsOn.value;
  const reduced = useReducedMotion();
  const track = handsTracks.value[wvId];
  const at = grabbedAt.value[tab.id];
  const paused = !!tab.paused && tab.control === "person";
  const visibleReceipt = useRef<{ tabId: string; viewId: string; at: number; shown: boolean; retired: boolean }>();
  const receipt = visibleReceipt.current;
  const sameReceipt = receipt?.tabId === tab.id && receipt.viewId === wvId && receipt.at === at;
  const hint = on && hintShown(at, paused) && !(sameReceipt && receipt.retired);
  useLayoutEffect(() => {
    if (!on || !tab.agent || at === undefined) {
      visibleReceipt.current = undefined;
    } else if (!sameReceipt) {
      visibleReceipt.current = { tabId: tab.id, viewId: wvId, at, shown: hint, retired: false };
    } else if (hint) {
      receipt.shown = true;
    } else if (!paused && receipt.shown) {
      // Only a hint already shown for this pause retires. A fresh grab can still wait for the first paused snapshot.
      receipt.retired = true;
    }
  }, [at, hint, on, paused, receipt, sameReceipt, tab.agent, tab.id, wvId]);
  // The hint goes on its own after a moment, and with it the record of the grab. The pause lands a moment after the press (the
  // control state is saved first), so the record is kept for the whole moment, not dropped while the tab still reads as driving.
  useEffect(() => {
    if (at === undefined) return;
    const left = at + HINT_MS - Date.now();
    if (left <= 0) { forgetGrab(tab.id); return; }
    const t = setTimeout(() => forgetGrab(tab.id), left);
    return () => clearTimeout(t);
  }, [at, tab.id]);
  const driving = tab.control !== "person" && !tab.paused;
  const cursorButton = useRef<HTMLButtonElement>(null);
  const committedVisit = useRef<string>();
  const visit = JSON.stringify([tab.id, tab.openedAt, tab.url, tab.profile, tab.private, wvId]);
  const anchor = pauseActions?.current;
  const from = cursorButton.current;
  const doc = from?.ownerDocument;
  // Only the cursor this Lab switch is removing can give focus back to the same tab's existing Pause.
  const target = !on && driving && tab.agent && committedVisit.current === visit && from &&
    doc?.activeElement === from ? anchor?.querySelector<HTMLButtonElement>("button.ab-pause") : undefined;
  useLayoutEffect(() => {
    committedVisit.current = on && driving && tab.agent ? visit : undefined;
    if (!target || !from || from.isConnected || !anchor?.isConnected || pauseActions?.current !== anchor ||
        !target.isConnected || !anchor.contains(target) || target.disabled || target.ownerDocument !== doc ||
        target.closest('[hidden], [inert], [aria-hidden="true"]') || !doc?.hasFocus() || frameHidden(doc)) return;
    if (doc.activeElement === doc.body) target.focus({ preventScroll: true });
  });
  if (!on || !tab.agent) return null;
  const cursor = track?.cursor;
  const trail = driving && trailShown(on, reduced) ? track?.trail ?? [] : [];
  if (!trail.length && !(driving && cursor) && !hint) return null;
  return (
    <div class="hands-layer" data-testid="hands-layer">
      {trail.map((t, i) => <TrailMark key={`${t.x},${t.y}`} t={t} i={i} />)}
      {driving && cursor && (
        <button
          type="button"
          ref={cursorButton}
          class="hands-grab"
          style={{ left: px(cursor.x - 6), top: px(cursor.y - 6) }}
          aria-label="The agent's cursor. Press to pause the agent."
          title="Grab to pause"
          onClick={() => void grabCursor(tab, on)}
        />
      )}
      {hint && (
        <div class="hands-hint" role="status" style={{ left: px((cursor?.x ?? 12) + 18), top: px((cursor?.y ?? 12) + 18) }}>{HINT_TEXT}</div>
      )}
    </div>
  );
}
