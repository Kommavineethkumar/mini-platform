// Phone as a remote hand (Labs: labs.remotehand; state/remoteHandStore.ts): the person's own second cursor, from their paired phone,
// drawn inside Mini's window. It is theirs, so it is their colour (blue, never a guest's violet, never the agent's orange) and it
// says which phone it comes from. It takes no pointer, fades after five seconds still, and shows a refusal beside it for a moment
// ("“Allow once” needs your hand on the Mac."). Screen readers hear refusals through `announce`, not from this drawing.
import { useEffect, useState } from "preact/hooks";
import { FADE_MS, faded, toViewport } from "../state/remoteHand";
import { handCursor, handTip } from "../state/remoteHandStore";
import "./remoteHand.css";

export function RemoteHandMount() {
  const c = handCursor.value;
  const tip = handTip.value;
  const [now, setNow] = useState(Date.now);
  // Wake once when the cursor should fade and once when the tip should go.
  useEffect(() => {
    const t = Date.now();
    const marks = [c ? c.at + FADE_MS : 0, tip ? tip.until : 0].filter((m) => m > 0);
    // A mark already passed that this drawing has not caught up with: catch up now.
    if (marks.some((m) => m <= t && m > now)) { setNow(t); return; }
    const waits = marks.map((m) => m - t).filter((ms) => ms > 0);
    if (!waits.length) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(...waits) + 20);
    return () => clearTimeout(timer);
  }, [c, tip, now]);
  if (!c) return null;
  const p = toViewport(c, globalThis.innerWidth || 0, globalThis.innerHeight || 0);
  const tipOn = !!tip && tip.until > now;
  return (
    <div class="rhand" data-testid="remote-hand" aria-hidden="true" data-faded={faded(c, now) && !tipOn ? "" : undefined}
      style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2 1l11 6-5 1.5L6 14z" /></svg>
      <span class="rhand-tag">{c.label}</span>
      {tipOn && <span class="rhand-tip">{tip.text}</span>}
    </div>
  );
}
