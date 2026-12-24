// Trying a teammate's app together, from the screen (core/teamTry.ts): the switch under the app, who else is trying it, and clearing what
// was added. The records themselves go straight between the app's frame and the team's room.
import { Button, Dialog } from "@mini/kit";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { TeamApps } from "../core/teamApps";
import type { TeamTry } from "../core/teamTry";

export interface Together {
  /** The records that everyone who tries it adds to, once they are here. */
  live?: TeamTry;
  opening: boolean;
  problem?: string;
  start: () => void;
  stop: () => void;
}

/** `key` is the app whose records they are; `at` once opens them without a press, for someone who came here to do that. */
export function useTogether(team: TeamApps, key: string, at: boolean): Together {
  const [on, setOn] = useState(at), [live, setLive] = useState<TeamTry>(), [problem, setProblem] = useState<string>();
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!on) return;
    let gone = false, mine: TeamTry | undefined, off: (() => void) | undefined;
    setProblem(undefined);
    void team.together(key).then((t) => {
      if (gone) { t.close(); return; }
      mine = t; off = t.onChange(() => redraw((n) => n + 1)); setLive(t);
    }, (e) => { if (!gone) { setOn(false); setProblem(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); } });
    return () => { gone = true; off?.(); mine?.close(); setLive(undefined); };
  }, [on, key]);
  const start = useCallback(() => setOn(true), []), stop = useCallback(() => setOn(false), []);
  return { ...(live ? { live } : {}), opening: on && !live, ...(problem ? { problem } : {}), start, stop };
}

/** What the line under the app says while it is tried together: who is here, and who sees what. */
export function togetherLine(live: Pick<TeamTry, "others" | "canWrite">): string {
  const all = live.others(), who = all.length > 2 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} more` : all.join(" and ");
  if (!live.canWrite()) return all.length ? `You see what ${who} ${all.length === 1 ? "adds" : "add"}, but can't change it.` : "You see what your team adds, but can't change it.";
  return all.length ? `${who} ${all.length === 1 ? "is" : "are"} here too. You see what each other adds.` : "What you add here is there for your team too, when they try it together.";
}

export function TogetherButtons({ name, together }: { name: string; together: Together }) {
  const { live, opening, start, stop } = together;
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const shut = useRef(false);
  useEffect(() => () => { shut.current = true; }, []);
  const clear = async () => {
    setBusy(true); setError(undefined);
    try { await live?.clear(); if (!shut.current) setAsking(false); } catch (e) { if (!shut.current) setError(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); }
    if (!shut.current) setBusy(false);
  };
  return (
    <>
      {live && live.canWrite() && live.count() > 0 && <Button kind="ghost" size="sm" onClick={() => setAsking(true)}>Clear…</Button>}
      <Button size="sm" icon="users" pressed={Boolean(live)} disabled={opening} title="Everyone who tries it this way sees what the others add. Starts the app again." onClick={live ? stop : start}>Try it together</Button>
      {asking && live && (
        <Dialog title="Clear what was added?" alert width={420} onClose={() => setAsking(false)} sub={`Everything that you and your team added to ${name} while trying it goes, for everyone. The app itself stays as it is.`}
          footer={<><Button onClick={() => setAsking(false)}>Keep it</Button><Button kind="danger" disabled={busy} onClick={() => void clear()}>Clear it</Button></>}>
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
    </>
  );
}
