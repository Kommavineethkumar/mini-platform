// The team's handoffs for the whole Voice view: the room is opened once, so the mode switch can show that one arrived, and the
// debrief view reads and writes through it. In a person's own workspace nothing is loaded and nothing is opened.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, onFrameHidden } from "@mini/kit";
import { mini } from "@mini/sdk";
import { heardFrom, isNews, withHeard } from "../core/listenNew";
import { withBoard, type HandoffContent, type TeamHandoff } from "../core/teamHandoff";
import type { HandoffTeam } from "../session/handoffTeam";
import { teamOf } from "../session/teamOf";
import { joined } from "../words/take";
import type { TeamStatus } from "../session/teamRoom";
import type { Board } from "../session/handoffBoard";
import { useBoard } from "./useBoard";

export interface HandoffsView {
  /** none: a person's own workspace, where none of this is shown. */
  phase: "none" | "opening" | "failed" | "open";
  team: HandoffTeam | null;
  list: TeamHandoff[];
  status: TeamStatus;
  canWrite: boolean;
  /** The team's Board, or null while none is known to be here; `noBoard` once it is known that there is none. */
  board: Board | null; noBoard: boolean;
  /** A teammate's handoff arrived since the last look. */
  fresh: boolean;
  /** A teammate's, of the last days, that was neither heard nor opened on this device. */
  isNew(h: TeamHandoff): boolean;
  heard(key: string): void;
  /** The list is on screen: what is in it now counts as seen. */
  look(): void;
  retry(): void;
  /** What is typed as an answer and not shared yet, by question (`questionPlace`). In memory only, and kept while Voice is open. */
  answers: Map<string, { text: string; /** It was shared without a connection and then refused. */ refused?: true }>;
  /** What is said into a box that is gone, added to the answer to that question. `was`: what the box began with, where nothing was changed in it. */
  addLateAnswer(place: string, was: string): (words: string) => void;
  /** Handoffs that waited for a connection and could not be shared after all, until each is a draft again. */
  returned: HandoffContent[];
}

/** The time of the newest handoff at the last look, for each workspace. Kept on this device only, so no one else is told what was opened. */
const seenKey = (scope: string) => `voice.handoffs.seen:${encodeURIComponent(scope)}`;
/** Which were heard or opened, kept the same way. `from`: when this began to be kept; what was looked at before then is not news. */
const heardKey = (scope: string) => `voice.handoffs.heard:${encodeURIComponent(scope)}`;
interface Heard { heard: string[]; from: number }

/** The team Voice is in (`teamOf`), and how often its room had to be opened again: when Voice went somewhere else, and on `retry`. */
export function useTeamHere(): { where: string; again: number; retry: () => void } {
  const [where, setWhere] = useState(() => teamOf(mini));
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let was = where;
    // A room closes itself as soon as Voice leaves its workspace, so it is opened again even when the person is straight back.
    const moved = () => { const next = teamOf(mini); if (next === was) return; was = next; mini.shared?.show(null); setWhere(next); setAgain((n) => n + 1); };
    moved();
    try { return mini.collab.onScope(moved); } catch { return undefined; }
  }, []);
  return { where, again, retry: useCallback(() => setAgain((n) => n + 1), []) };
}

export function useHandoffs(): HandoffsView {
  const { where, again, retry } = useTeamHere();
  const [team, setTeam] = useState<HandoffTeam | null>(null);
  const [failed, setFailed] = useState(false);
  const [seen, setSeen] = useState<number | null>(null);
  const [known, setKnown] = useState<Heard | null>(null);
  /** Counts the room's changes: `list` is read again for each. */
  const [turn, setTurn] = useState(0);
  const [answers] = useState<HandoffsView["answers"]>(() => new Map());
  /** By workspace: one that has to wait for the person's other draft is still there when they come back to its workspace. */
  const [returned] = useState(() => new Map<string, HandoffContent[]>());

  useEffect(() => {
    if (!where) return;
    let live = true, open: HandoffTeam | null = null;
    const offs: (() => void)[] = [];
    setFailed(false);
    void import("../session/handoffTeam").then((m) => m.openHandoffTeam(mini.collab)).then(async (t) => {
      if (!live || !t) { t?.close(); if (live) setFailed(true); return; }
      open = t;
      offs.push(t.onChange(() => setTurn((n) => n + 1)));
      const [was, had] = await Promise.all([seenKey, heardKey].map((k) => mini.kv.get<unknown>(k(t.key)).catch(() => undefined)));
      if (!live) return;
      offs.push(t.onReturned((r) => {
        if ("content" in r) returned.set(t.key, [...(returned.get(t.key) ?? []), r.content]);
        // Not over what was typed there since.
        else if (!answers.get(r.place)?.text.trim()) answers.set(r.place, { text: r.text, refused: true });
        setTurn((n) => n + 1);
      }));
      const looked = typeof was === "number" && Number.isFinite(was) ? was : 0, kept = had as Partial<Heard> | undefined;
      const next: Heard = { heard: heardFrom(kept?.heard), from: typeof kept?.from === "number" ? kept.from : looked };
      if (!kept) void mini.kv.set(heardKey(t.key), next).catch(() => { /* begun again next time */ });
      setSeen(looked); setKnown(next);
      setTeam(t);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; for (const off of offs) off(); open?.close(); setTeam(null); setSeen(null); setKnown(null); };
  }, [where, again]);

  const kept = useMemo(() => team?.list() ?? [], [team, turn]), onBoard = useBoard(team, kept);
  // Read again with each reading of the Board: how long a task has been on its way there goes by the clock.
  const list = useMemo(() => withBoard(team?.list() ?? [], onBoard.says), [kept, onBoard.turn, onBoard.says]);
  const newest = list.reduce((m, h) => (h.mine || h.waiting ? m : Math.max(m, h.at)), 0);
  const fresh = seen !== null && newest > seen;
  const now = useRef({ team, list, known, newest, fresh });
  now.current = { team, list, known, newest, fresh };
  const heardSet = useMemo(() => new Set(known?.heard), [known]);
  const heard = useCallback((key: string) => {
    const { team: t, list: l, known: k } = now.current;
    if (!t || !k || k.heard.includes(key)) return;
    const next = { ...k, heard: withHeard(k.heard, key, t.status() === "live" ? l : null) };
    now.current.known = next; setKnown(next);
    void mini.kv.set(heardKey(t.key), next).catch(() => { /* it is new again next time */ });
  }, []);
  const look = useCallback(() => {
    const n = now.current;
    if (!n.team || !n.fresh || frameHidden()) return;
    setSeen(n.newest);
    void mini.kv.set(seenKey(n.team.key), n.newest).catch(() => { /* the mark comes back next time */ });
  }, []);
  return { phase: !where ? "none" : team ? "open" : failed ? "failed" : "opening", team, list, status: team?.status() ?? "loading", canWrite: !!team?.canWrite(), board: onBoard.board, noBoard: onBoard.missing, fresh, isNew: (h) => !!known && h.at > known.from && isNews(h, heardSet, Date.now()), heard, look, retry, answers,
    addLateAnswer: (place, was) => (words) => { answers.set(place, { text: joined(answers.get(place)?.text ?? was, words) }); setTurn((n) => n + 1); },
    returned: (team && returned.get(team.key)) ?? [] };
}

/** Tells Mini which handoff or message is open, so that it can show who else has it open, its discussion and handing it on. Only one that everyone there has. */
export function useNamed(h: { key: string; title: string; waiting: boolean } | undefined): void {
  const [hidden, setHidden] = useState(frameHidden);
  useEffect(() => onFrameHidden(setHidden), []);
  const key = h && !h.waiting && !hidden ? h.key : "", title = h?.title ?? "";
  useEffect(() => { mini.shared?.show(key ? { key, title } : null); }, [key, title]);
  useEffect(() => () => mini.shared?.show(null), []);
}

/** Marks what is in the list as seen while the list is on screen, and again when a hidden view is shown. */
export function useLook(v: Pick<HandoffsView, "look" | "fresh"> | undefined, on: boolean): void {
  const look = v?.look;
  useEffect(() => { if (on) look?.(); }, [on, look, v?.fresh]);
  useEffect(() => (on && look ? onFrameHidden((hidden) => { if (!hidden) look(); }) : undefined), [on, look]);
}
