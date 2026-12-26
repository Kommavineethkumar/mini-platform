// What a run was asked to do, by its id: the log keeps only the id, and "run_8f2c" tells a person nothing. The Agent says what
// its own runs are called (`agent.runs.list.v1`, a read). A title is shown here and kept nowhere.
import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../../api/client";
import { AGENT_APP } from "../../state/pointerTail";
import { appById } from "../../state/store";
import { runMarks, type RunMark } from "./stories";

const NONE: ReadonlyMap<string, RunMark> = new Map();
/** Runs asked for at once: the most the Agent gives. */
const ASK = 200;
/** How often a run that still goes on is asked about. The question is itself a line in the log, so it never follows the log's own news. */
const GOING_MS = 20_000;

/** What the Agent calls its runs now; nothing when it is off or does not answer. */
export async function askRunMarks(): Promise<ReadonlyMap<string, RunMark>> {
  if (!appById.peek().get(AGENT_APP)?.enabled) return NONE;
  try { const r = await api.invoke({ action: "agent.runs.list.v1", input: { limit: ASK } }); return r.status === "ok" ? runMarks(r.output) : NONE; } catch { return NONE; }
}

/** `tasks`: the runs on the page. Asked when one is there that the last question did not know of, and now and then while one goes on. */
export function useRunMarks(on: boolean, tasks: readonly string[]): ReadonlyMap<string, RunMark> {
  const [marks, setMarks] = useState<ReadonlyMap<string, RunMark>>(NONE);
  const asked = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const news = on && tasks.some((t) => !asked.current.has(t));
  const going = on && tasks.some((t) => { const s = marks.get(t)?.state; return s === "going" || s === "waits"; });
  const ask = () => {
    // Without an answer the jobs keep the names they have; nothing on the page waits for it.
    void askRunMarks().then((m) => { if (live.current && m.size) setMarks(m); });
  };
  useEffect(() => {
    if (!news) return;
    for (const t of tasks) asked.current.add(t);
    ask();
  });
  useEffect(() => {
    if (!going) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") ask(); }, GOING_MS);
    return () => clearInterval(t);
  }, [going]);
  return marks;
}
