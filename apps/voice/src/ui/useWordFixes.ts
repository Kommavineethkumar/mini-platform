// The words Voice gets wrong: the person's own, for the offer after a correction and the list in Settings, and the ones their team
// shares. In a team's workspace somebody else may be signed in on this computer when Voice opens again, and the names a person talks
// about are their own, so there each person's list is kept under their own id.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { readOff, type TeamWord } from "../core/teamWords";
import { changeFixes, readFixes, withFix, withoutFix, wordKey, type WordFix } from "../core/wordFixes";
import { ownFixesKey } from "../session/teamOf";
import type { TeamStatus } from "../session/teamRoom";
import type { WordTeam } from "../session/wordTeam";
import { useTeamHere } from "./useHandoffs";

export interface WordFixes {
  list: readonly WordFix[];
  /** Rejects when it could not be saved; false when there was no room or nothing to add. */
  add(fix: WordFix): Promise<boolean>;
  remove(from: string): Promise<boolean>;
  /** Another heard word or spelling in the place of one that is there. */
  replace?(was: string, fix: WordFix): Promise<boolean>;
}

/** Undefined where they cannot be kept. */
export function useWordFixes(): WordFixes | undefined {
  const [list, setList] = useState<readonly WordFix[]>([]);
  const [here, setHere] = useState(() => ownFixesKey(mini));
  useEffect(() => {
    let live = true;
    const read = () => {
      const at = ownFixesKey(mini);
      setHere(at);
      if (!at) { setList([]); return; }
      void mini.kv.get(at).then((raw) => { if (live && ownFixesKey(mini) === at) setList(readFixes(raw)); }, () => { /* keep what is shown */ });
    };
    read();
    const offs = [mini.on("storage.changed", (e) => { if (e.key === ownFixesKey(mini)) read(); }), mini.on("context", () => { setList([]); read(); })];
    return () => { live = false; for (const off of offs) off(); };
  }, []);
  const change = async (fn: (now: WordFix[]) => WordFix[] | null): Promise<boolean> => {
    const at = ownFixesKey(mini);
    if (!at || at !== here) return false;
    const done = await changeFixes(mini.kv, at, fn);
    if (done) setList(readFixes(await mini.kv.get(at)));
    return done;
  };
  return here ? { list, add: (fix) => change((now) => withFix(now, fix)), remove: (from) => change((now) => withoutFix(now, from)), replace: (was, fix) => change((now) => withFix(withoutFix(now, was), fix)) } : undefined;
}

export interface TeamWords {
  phase: "opening" | "failed" | "open";
  team: WordTeam | null;
  list: readonly TeamWord[];
  status: TeamStatus;
  canWrite: boolean;
  /** Turned off by this person, for themselves. */
  isOff(word: TeamWord): boolean;
  setOff(word: TeamWord, off: boolean): Promise<void>;
  retry(): void;
}

/** The words of the team Voice is in; undefined in a person's own workspace, where nothing is loaded and nothing is opened. */
export function useTeamWords(): TeamWords | undefined {
  const { where, again, retry } = useTeamHere();
  const [team, setTeam] = useState<WordTeam | null>(null);
  const [failed, setFailed] = useState(false);
  const [off, setOff] = useState<readonly string[]>([]), offNow = useRef(off);
  const turnOff = (next: readonly string[]) => { offNow.current = next; setOff(next); };
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!where) return;
    let live = true, open: WordTeam | null = null, stop: (() => void) | undefined;
    setFailed(false);
    void import("../session/wordTeam").then((m) => m.openWordTeam(mini.collab)).then(async (t) => {
      if (!live || !t) { t?.close(); if (live) setFailed(true); return; }
      open = t;
      stop = t.onChange(() => setTurn((n) => n + 1));
      const was = readOff(await mini.kv.get(t.offKey).catch(() => undefined));
      if (live) { turnOff(was); setTeam(t); }
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; stop?.(); open?.close(); setTeam(null); turnOff([]); };
  }, [where, again]);
  const list = useMemo(() => team?.list() ?? [], [team, turn]);
  if (!where) return undefined;
  return {
    phase: team ? "open" : failed ? "failed" : "opening", team, list, status: team?.status() ?? "loading", canWrite: !!team?.canWrite(), retry,
    isOff: (w) => off.includes(wordKey(w.from)),
    async setOff(w, on) {
      if (!team) return;
      // Only of words still shared, so the list does not grow with what is long gone.
      const k = wordKey(w.from), there = new Set(list.map((x) => wordKey(x.from))), was = offNow.current;
      const next = [...was.filter((x) => x !== k && there.has(x)), ...(on ? [k] : [])];
      // At once, so that the next press goes on from here and does not write this one away.
      turnOff(next);
      try { await mini.kv.set(team.offKey, next); } catch (e) { if (offNow.current === next) turnOff(was); throw e; }
    },
  };
}
