// The usual days and repeating hours of the workspace in front, read when Today opens, after each change of the plan, and when
// another window or the Agent changes them.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Row } from "../core";
import { inPlaces, readDay, readRepeat, type Repeat, type UsualDay } from "./model";

export interface Usual { days: UsualDay[]; repeats: Repeat[]; /** Whether they have been read. */ ready: boolean; failed: boolean; again: () => void }
const rowsOf = (out: unknown, name: string): Row[] => { const list = (out as Record<string, unknown> | null)?.[name]; return Array.isArray(list) ? (list as Row[]) : []; };

export function useUsual(hours: readonly Row[], loaded: boolean): Usual {
  const [read, setRead] = useState<{ workspace: string | undefined; days: UsualDay[]; repeats: Repeat[] } | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const workspace = mini.context?.workspace, asked = useRef(0);
  const again = useCallback(() => setTurn((n) => n + 1), []);
  // Only a plan that has repeating hours has rules to read, and reading them goes through every hour.
  const any = useMemo(() => hours.some((h) => h.repeatId), [hours]);
  useEffect(() => {
    if (!loaded) return;
    const mine = ++asked.current;
    void Promise.resolve().then(() => Promise.all([mini.call<unknown>("capital.usualday.list.v1", {}), any ? mini.call<unknown>("capital.repeat.list.v1", {}) : null])).then(([d, r]) => {
      if (mine !== asked.current || mini.context?.workspace !== workspace) return;
      setRead({ workspace, days: inPlaces(rowsOf(d, "days").flatMap((x) => readDay(x) ?? [])), repeats: rowsOf(r, "repeats").flatMap((x) => readRepeat(x) ?? []) });
      setFailed(false);
    }, () => { if (mine === asked.current) setFailed(true); });
    return () => { asked.current++; };
  }, [hours, loaded, any, workspace, turn]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = mini.on?.("storage.changed", (e) => {
      if (e.workspace !== workspace || !/^capital\.(usualdays|repeats)\./.test(String(e.key ?? ""))) return;
      clearTimeout(timer);
      timer = setTimeout(again, 150);
    });
    return () => { clearTimeout(timer); off?.(); };
  }, [workspace]);
  const here = read?.workspace === workspace ? read : null;
  return useMemo(() => ({ days: here?.days ?? [], repeats: here?.repeats ?? [], ready: here !== null, failed, again }), [here, failed]);
}
