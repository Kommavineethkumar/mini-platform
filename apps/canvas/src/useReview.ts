// Review round, wired to Preact: the Labs switch as the Canvas app's settings say now and whenever they change. With the
// switch off nothing of the review round renders, and the canvas behaves exactly as before.
import { useEffect, useState } from "preact/hooks";
import { reviewRoundOn } from "./review";

interface MiniLike {
  settings?: Record<string, unknown>;
  on(event: "settings", fn: (s: Record<string, unknown>) => void): () => void;
}

/** The switch. A host that has no settings yet (or throws) reads as off. */
export function useReviewRoundSwitch(m: MiniLike | undefined): boolean {
  const read = () => { try { return reviewRoundOn(m?.settings); } catch { return false; } };
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (!m) return;
    setOn(read());
    try { return m.on("settings", (s) => setOn(reviewRoundOn(s))); } catch { return; }
  }, [m]);
  return on;
}
