// The board's Labs switches, followed live, and which Labs view covers the board. Turning a switch off mid-use closes its
// view at once, and turning it on again does not bring that view back.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { CHECKIN_LAB, COLUMN_LAB, DUE_LAB, HERE_LAB, LINE_LAB, LIST_LAB, PLAN_LAB, QUIET_LAB, ROOM_LAB, ROUND_LAB, SEVERAL_LAB, SINCE_LAB, WALK_LAB, WEEK_LAB, boardLab } from "./labs";

export type LabView = "walk" | "room" | "list" | "plan" | "round";
interface Switches { walk: boolean; checkin: boolean; room: boolean; quiet: boolean; since: boolean; list: boolean; column: boolean; several: boolean; due: boolean; plan: boolean; here: boolean; round: boolean; line: boolean; week: boolean }
const switches = (settings: unknown): Switches => ({ walk: boardLab(settings, WALK_LAB), checkin: boardLab(settings, CHECKIN_LAB), room: boardLab(settings, ROOM_LAB), quiet: boardLab(settings, QUIET_LAB), since: boardLab(settings, SINCE_LAB), list: boardLab(settings, LIST_LAB), column: boardLab(settings, COLUMN_LAB), several: boardLab(settings, SEVERAL_LAB), due: boardLab(settings, DUE_LAB), plan: boardLab(settings, PLAN_LAB), here: boardLab(settings, HERE_LAB), round: boardLab(settings, ROUND_LAB), line: boardLab(settings, LINE_LAB), week: boardLab(settings, WEEK_LAB) });

export interface BoardLabs extends Switches {
  /** The Labs view covering the board, or null. Never one whose switch is off. */
  view: LabView | null;
  show: (view: LabView | null) => void;
}

/** One of Board's Labs switches, followed live, for a view that is not the board. */
export function useBoardLab(key: string): boolean {
  const [on, setOn] = useState(() => { try { return boardLab(mini.settings, key); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setOn(boardLab(s, key))), [key]);
  return on;
}

export function useBoardLabs(): BoardLabs {
  const [on, setOn] = useState<Switches>(() => { try { return switches(mini.settings); } catch { return switches(undefined); /* not hosted yet */ } });
  const [view, show] = useState<LabView | null>(null);
  useEffect(() => mini.on("settings", (s) => setOn(switches(s))), []);
  const open = view && on[view] ? view : null;
  useEffect(() => { if (view && !open) show(null); }, [view, open]);
  return { ...on, view: open, show };
}
