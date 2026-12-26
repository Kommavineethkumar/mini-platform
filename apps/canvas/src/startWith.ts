// "Start a brainstorm" from elsewhere in Mini (`{ startWith: "brainstorm" }` in the view params): an empty board starts from that
// layout, as the card on it would. A board with anything on it is only opened: nothing is added beside what is there.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { starterById, type StarterId } from "./starters";

/** The layout view params ask for, or null. */
export function startOf(params: unknown): StarterId | null {
  const id = typeof params === "object" && params !== null ? (params as { startWith?: unknown }).startWith : undefined;
  return typeof id === "string" ? starterById(id)?.id ?? null : null;
}

/** What the frame was opened with. Mini keeps it with the pane no longer than until the frame has it, so a reload does not ask again. */
function firstAsk(): StarterId | null {
  try { return startOf(mini.view.params); } catch { return null; /* not hosted yet */ }
}

export interface StartWithBoard {
  /** The board is read, and in step when others are on it. */
  ready: boolean;
  count: number;
  readOnly: boolean;
  start: (id: StarterId) => void;
}

/** Returns what takes later view params: App.tsx has the one listener for them. */
export function useStartWith({ ready, count, readOnly, start }: StartWithBoard): (params: unknown) => void {
  const [asked, setAsked] = useState<StarterId | null>(firstAsk);
  const act = useRef(start);
  act.current = start;
  useEffect(() => {
    if (!asked || !ready) return;
    setAsked(null);
    if (count === 0 && !readOnly) act.current(asked);
  }, [asked, ready, count, readOnly]);
  return (params) => { const id = startOf(params); if (id) setAsked(id); };
}
