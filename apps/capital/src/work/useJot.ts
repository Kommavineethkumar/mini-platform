// The steps and notes of the hour being worked on. They are kept a moment after the last key, when Capital goes out of view and when
// the page is left, so nothing waits for a button. What another window or the Agent wrote shows when nothing here is unsaved.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain, type Row } from "../core";
import { cut } from "../words";
import { NOTES_MAX, readSteps, type Step } from "./workModel";

const WAIT_MS = 900;
interface Jot { notes: string; steps: Step[] }
const jotOf = (h: Row): Jot => ({ notes: typeof h.notes === "string" ? h.notes : "", steps: readSteps(h.steps) });

export function useJot(hour: Row, place: string | undefined, saved: () => void) {
  const [jot, setJot] = useState<Jot>(() => jotOf(hour)), [state, setState] = useState<"" | "saving" | "saved">(""), [problem, setProblem] = useState("");
  const now = useRef(jot), dirty = useRef<Partial<Jot>>({}), timer = useRef<ReturnType<typeof setTimeout>>(), under = useRef<Promise<boolean>>(Promise.resolve(true)), alive = useRef(true), going = useRef(false), told = useRef(saved);
  told.current = saved;
  /** Keeps what is unsaved, after what is on its way. False when it could not. */
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    under.current = under.current.then(async () => {
      const patch = dirty.current;
      if (!Object.keys(patch).length) return true;
      dirty.current = {}; going.current = true;
      if (alive.current) setState("saving");
      try {
        await mini.call("capital.hour.update.v1", { id: hour.id, ...patch, expectedWorkspace: place });
        if (alive.current) { setState("saved"); setProblem(""); told.current(); }
        return true;
      } catch (e) {
        dirty.current = { ...patch, ...dirty.current };
        if (alive.current) { setState(""); setProblem(explain(e)); }
        return false;
      } finally { going.current = false; }
    });
    return under.current;
  }, [hour.id, place]);
  const write = (part: Partial<Jot>, soon = false) => {
    if (part.notes !== undefined) part = { ...part, notes: cut(part.notes, NOTES_MAX) };
    now.current = { ...now.current, ...part }; dirty.current = { ...dirty.current, ...part };
    setJot(now.current); setState("");
    clearTimeout(timer.current);
    if (soon) void flush(); else timer.current = setTimeout(() => void flush(), WAIT_MS);
  };
  useEffect(() => { if (!going.current && !Object.keys(dirty.current).length) { now.current = jotOf(hour); setJot(now.current); } }, [hour.updatedAt]);
  useEffect(() => {
    alive.current = true;
    const off = mini.on("visibility", visible => { if (!visible) void flush(); }), leave = () => void flush();
    window.addEventListener("pagehide", leave);
    return () => { alive.current = false; off(); window.removeEventListener("pagehide", leave); void flush(); };
  }, [flush]);
  return { ...jot, write, flush, state, problem };
}
