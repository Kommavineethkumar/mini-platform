// The apps a starter set fills (docs/design/project-starters.md), apart from the sets, so asking whether one is here stays small.
export const STARTER_APPS = {
  task: { id: "dev.mini.teamboard", name: "Board" },
  note: { id: "dev.mini.notes", name: "Notes" },
  event: { id: "dev.mini.schedule", name: "Schedule" },
  board: { id: "dev.mini.canvas", name: "Canvas" },
} as const;
export type StarterKind = keyof typeof STARTER_APPS;
export const STARTER_KINDS = Object.keys(STARTER_APPS) as StarterKind[];
