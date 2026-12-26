// The block Focus runs for an hour, as Capital sees it: read when Capital opens or comes back into view, now and then while one is on,
// and when its time is up. Every change goes to Focus, which refuses one made to a block that is not as it was read.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain, type Row } from "../core";
import { askFocus, miniSources } from "../day/sources";
import { isOn, readTimer, sameTimer, spentOn, type Timer } from "./workModel";

const STATUS = "focus.session.status.v1";
const ACTS = { pause: "focus.session.pause.v1", resume: "focus.session.resume.v1", more: "focus.session.extend.v1", finish: "focus.session.complete.v1", stop: "focus.session.cancel.v1" } as const;
/** How often a block that is on is read again: it can be paused or ended from Mini's top band and from Focus. */
const AGAIN_MS = 15_000;
const UNSURE = "Mini did not confirm a Focus timer for this hour. Check Focus before trying again.";

export interface Work {
  timer: Timer | null; /** Whether Focus is here to keep the time; null until that is known. */ here: boolean | null;
  busy: boolean; problem: string; clear: () => void;
  read: () => Promise<Timer | null>;
  start: (hour: Row, minutes: number) => Promise<boolean>;
  change: (what: keyof typeof ACTS, input?: object) => Promise<boolean>;
}

export function useWork(place: string | undefined): Work {
  const [timer, setTimer] = useState<Timer | null>(null), [here, setHere] = useState<boolean | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const turn = useRef(0), latest = useRef<Timer | null>(null), working = useRef(false), alive = useRef(true);
  const put = (t: Timer | null) => { if (!sameTimer(latest.current, t)) { latest.current = t; setTimer(t); } };
  const read = useCallback(async (): Promise<Timer | null> => {
    const mine = ++turn.current, there = await miniSources.actions();
    if (mine !== turn.current || !alive.current) return latest.current;
    if (!there?.has(STATUS)) { setHere(there ? false : null); put(null); return null; }
    try {
      const t = readTimer(await mini.call(STATUS, { expectedWorkspace: place }));
      if (mine === turn.current && alive.current) { setHere(true); put(t); }
      return t;
    } catch { return latest.current; }
  }, [place]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    latest.current = null; setTimer(null); setHere(null); setProblem("");
    void read();
    const off = mini.on("visibility", visible => { if (visible) void read(); });
    return () => { off(); turn.current++; };
  }, [read]);
  const on = isOn(timer), ends = timer?.state === "running" ? timer.endsAt : 0;
  useEffect(() => {
    if (!on) return;
    const every = typeof mini.activeInterval === "function" ? mini.activeInterval(() => void read(), AGAIN_MS, { resume: "always" }) : undefined, plain = every ? undefined : setInterval(() => void read(), AGAIN_MS);
    // Its last second: Focus counts it then, and the page goes on to what comes after.
    const last = ends ? setTimeout(() => void read(), Math.max(0, Math.min(ends - Date.now(), 0x7fffffff)) + 300) : undefined;
    return () => { every?.(); clearInterval(plain); clearTimeout(last); };
  }, [on, ends, read]);

  /** One change at a time: a second press of a button before the first is answered is the same press. */
  const once = async (run: () => Promise<boolean>): Promise<boolean> => {
    if (working.current) return false;
    working.current = true; setBusy(true); setProblem("");
    try { return await run(); } finally { working.current = false; if (alive.current) setBusy(false); }
  };
  const start: Work["start"] = (hour, minutes) => once(async () => {
    let words = UNSURE;
    try {
      const r = await mini.intents.send({ intent: "focus.start", data: { title: hour.intention, minutes, linkedHourId: hour.id, category: hour.category, expectedWorkspace: place, back: { view: "main", params: { closeHourId: hour.id } } } });
      const session = (r.output as { session?: { status?: unknown; linkedHourId?: unknown } } | undefined)?.session;
      if (r.ok && session?.status === "active" && session.linkedHourId === hour.id) { await read(); return true; }
      words = r.status === "pending" ? "Focus is waiting for approval in Requests." : r.status === "cancelled" ? "Focus start cancelled." : r.status === "none" ? "Focus keeps the time, and it is not here. Your steps and notes work without it." : UNSURE;
    } catch { /* the words above */ }
    if (alive.current) setProblem(words);
    await read();
    return false;
  });
  const change: Work["change"] = (what, input = {}) => once(async () => {
    const make = async (now: Timer | null, again: boolean): Promise<boolean> => {
      if (!isOn(now)) return what === "finish" && again;
      try { await mini.call(ACTS[what], { ...input, expectedWorkspace: place, expectedTimer: now.as }); await read(); return true; } catch (e) {
        const t = await read();
        // It was changed somewhere else since it was read. The end is meant for the block as it is now; anything else is only shown as it is.
        if (!sameTimer(t, now)) return what === "finish" && !again && (!isOn(t) || t.hourId === now.hourId) ? make(t, true) : false;
        if (alive.current) setProblem(explain(e));
        return false;
      }
    };
    return make(latest.current, false);
  });
  return { timer, here, busy, problem, clear: () => setProblem(""), read, start, change };
}

/** How far back blocks for one hour are looked for. */
const BACK_MS = 30 * 86_400_000;
/** The time Focus counted for an hour. `key` changes when there may be more of it. */
export function useSpent(hourId: string, key: string): { minutes: number; times: number } | null {
  const [spent, setSpent] = useState<{ minutes: number; times: number } | null>(null);
  useEffect(() => {
    let mine = true;
    const now = Date.now();
    void askFocus(miniSources, now - BACK_MS, now).then(a => { if (mine) setSpent(spentOn(a, hourId)); });
    return () => { mine = false; };
  }, [hourId, key]);
  return spent;
}
