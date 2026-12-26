// The apps a starter set fills (docs/design/project-starters.md), apart from the sets, so asking whether one is here stays small.
import * as MINI from "@mini/types/appIds";

export const STARTER_APPS = {
  task: { id: MINI.teamboard, name: "Board" },
  note: { id: MINI.notes, name: "Notes" },
  event: { id: MINI.schedule, name: "Schedule" },
  board: { id: MINI.canvas, name: "Canvas" },
} as const;
export type StarterKind = keyof typeof STARTER_APPS;
export const STARTER_KINDS = Object.keys(STARTER_APPS) as StarterKind[];
