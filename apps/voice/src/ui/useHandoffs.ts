// The team's handoffs for the whole Voice view: the room is opened once, so the mode switch can show that one arrived, and the
// debrief view reads and writes through it. In a person's own workspace nothing is loaded and nothing is opened.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, onFrameHidden } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { TeamHandoff } from "../core/teamHandoff";
import type { HandoffTeam, TeamStatus } from "../session/handoffTeam";

export interface HandoffsView {
  /** none: a person's own workspace, where none of this is shown. */
  phase: "none" | "opening" | "failed" | "open";
  team: HandoffTeam | null;
  list: TeamHandoff[];
  status: TeamStatus;
  canWrite: boolean;
  /** The time of the newest handoff at the last look; null until it is known. */
  seen: number | null;
  /** A teammate's handoff arrived since the last look. */
  fresh: boolean;
  /** The list is on screen: what is in it now counts as seen. */
  look(): void;
  retry(): void;
}

const SEEN_KEY = "voice.handoffs.seen";
/** Kept on this device only, so no one else is told what was opened. */
interface Seen { scope: string; at: number }

/** The team this frame is in, as one string that changes when the room has to be opened again; "" in a person's own workspace. */
function teamOf(): string {
  try {
    const s = mini.collab.scope();
    return s.kind === "personal" || !s.self ? "" : `${s.key} ${s.self.id}`;
  } catch { return ""; }
}

export function useHandoffs(): HandoffsView {
  const [where, setWhere] = useState(teamOf);
  const [again, setAgain] = useState(0);
  const [team, setTeam] = useState<HandoffTeam | null>(null);
  const [failed, setFailed] = useState(false);
  const [seen, setSeen] = useState<number | null>(null);
  /** Counts the room's changes: `list` is read again for each. */
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    try { return mini.collab.onScope(() => setWhere(teamOf())); } catch { return undefined; }
  }, []);

  useEffect(() => {
    if (!where) return;
    let live = true, open: HandoffTeam | null = null, off = () => {};
    setFailed(false);
    void import("../session/handoffTeam").then((m) => m.openHandoffTeam(mini.collab)).then(async (t) => {
      if (!live || !t) { t?.close(); if (live) setFailed(true); return; }
      open = t;
      off = t.onChange(() => setTurn((n) => n + 1));
      const was = await mini.kv.get<Seen>(SEEN_KEY).catch(() => undefined);
      if (!live) return;
      setSeen(was?.scope === t.key && Number.isFinite(was.at) ? was.at : 0);
      setTeam(t);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; off(); open?.close(); setTeam(null); setSeen(null); };
  }, [where, again]);

  const list = useMemo(() => team?.list() ?? [], [team, turn]);
  const newest = list.reduce((m, h) => (h.mine || h.waiting ? m : Math.max(m, h.at)), 0);
  const fresh = seen !== null && newest > seen;
  const now = useRef({ team, newest, fresh });
  now.current = { team, newest, fresh };
  const look = useCallback(() => {
    const n = now.current;
    if (!n.team || !n.fresh || frameHidden()) return;
    setSeen(n.newest);
    void mini.kv.set(SEEN_KEY, { scope: n.team.key, at: n.newest } satisfies Seen).catch(() => { /* the mark comes back next time */ });
  }, []);
  const retry = useCallback(() => setAgain((n) => n + 1), []);
  return { phase: !where ? "none" : team ? "open" : failed ? "failed" : "opening", team, list, status: team?.status() ?? "loading", canWrite: !!team?.canWrite(), seen, fresh, look, retry };
}

/** Marks what is in the list as seen while the list is on screen, and again when a hidden view is shown. */
export function useLook(v: HandoffsView | undefined, on: boolean): void {
  const look = v?.look;
  useEffect(() => { if (on) look?.(); }, [on, look, v?.fresh]);
  useEffect(() => (on && look ? onFrameHidden((hidden) => { if (!hidden) look(); }) : undefined), [on, look]);
}
