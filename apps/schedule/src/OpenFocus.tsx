// "Start focus" on a time set aside for a Board task, on the Up next strip (focusTime.ts). The event's dialog has its own "Focus on this" (doing.ts).
// Nothing is drawn until Mini has said that Focus is here.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import type { EventAbout, Span } from "./model";
import { taskPlace } from "./about";
import { focusHere, focusMinutes, focusOpen } from "./focusTime";

export function OpenFocus({ about, planned, now, onError }: {
  about: EventAbout; planned: Span | null; now: number;
  onError: (e: unknown) => void;
}) {
  const due = focusMinutes(about, planned, now) !== null;
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!due) return;
    let live = true;
    const ask = () => void Promise.resolve().then(() => mini.cap<unknown>("actions.invoke", "list", {})).then(focusHere, () => false).then((v) => { if (live) setHere(v); });
    ask();
    const off = mini.on("visibility", (v) => { if (v) ask(); });
    return () => { live = false; off?.(); };
  }, [due]);
  if (!due || !here) return null;
  return <Button type="button" size="sm" kind="ghost" icon="play" title="Open Focus with this task, set to end when this time ends"
    onClick={() => {
      const at = Date.now(), minutes = focusMinutes(about, planned, at), place = taskPlace(about, mini.context) ?? mini.context;
      if (minutes === null || !place) return;
      try { mini.ui.openView(focusOpen(about, minutes, place, at)); } catch (e) { onError(e); }
    }}>Start focus</Button>;
}
