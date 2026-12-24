// Start Focus timer on an hour: asks Focus through an intent, once at a time, and says what came of it.
import { mini } from "@mini/sdk";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Row } from "./core";

const UNSURE = "Mini did not confirm a Focus timer for this hour. Check Focus before trying again.";

export function useStartFocus() {
  const [message, setMessage] = useState("");
  const [starting, setStarting] = useState(false);
  const pending = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const start = async (hour: Row) => {
    const workspace = mini.context?.workspace;
    if (pending.current || !workspace) return;
    pending.current = true;
    setStarting(true);
    setMessage("");
    const current = () => active.current && mini.context?.workspace === workspace;
    try {
      const r = await mini.intents.send({ intent: "focus.start", data: {
        title: hour.intention, minutes: 60, linkedHourId: hour.id, category: hour.category, expectedWorkspace: workspace,
        back: { view: "main", params: { closeHourId: hour.id } },
      } });
      if (!current()) return;
      const session = (r.output as { session?: { status?: unknown; linkedHourId?: unknown } } | undefined)?.session;
      if (r.ok && session?.status === "active" && session.linkedHourId === hour.id) setMessage("Focus timer started.");
      else if (r.status === "pending") setMessage("Focus is waiting for approval in Requests.");
      else if (r.status === "cancelled") setMessage("Focus start cancelled.");
      else if (r.status === "none") setMessage("No app handled this request. Install Focus to start a timer.");
      else setMessage(UNSURE);
    } catch {
      if (current()) setMessage(UNSURE);
    } finally {
      pending.current = false;
      if (active.current) setStarting(false);
    }
  };
  return { message, starting, start };
}
