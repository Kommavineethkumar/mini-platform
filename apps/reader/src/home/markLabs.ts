// Which of the Labs tools that keep something by a PDF's path are on now (carryMarks.ts, fetched only when one is).
import { mini } from "@mini/sdk";
import { labSwitches } from "../labs/settings";
import { passOnOn } from "../passon/switch";
import { readToOn } from "../sitting/seam";

export interface MarkLabs { passed: boolean; sitting: boolean; paper: boolean; dates: boolean }
/** Null with all of them off. */
export function markLabs(): MarkLabs | null {
  let settings: unknown;
  try { settings = mini.settings; } catch { return null; }
  const { paper, dates } = labSwitches(settings), sitting = readToOn(settings);
  // The tasks made from duties are the same marks, so that switch looks after them too.
  const passed = passOnOn(settings) || dates;
  return passed || sitting || paper ? { passed, sitting, paper, dates } : null;
}
