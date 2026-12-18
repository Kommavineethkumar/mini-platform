/** The storage keys memory lives under. A module of its own so the store can name them without loading the engine. */
export const KEY = {
  person: "mem2.person",
  ws: "mem2.ws",
  project: (id: string) => `mem2.p.${id.slice(0, 120)}`,
  chat: (id: string) => `mem2.c.${id.slice(0, 120)}`,
  index: "mem2.index",
  migrated: "mem2.migrated",
  /** Never written: reading it asks whether the person's store answers at all, without fetching their notes. */
  probe: "mem2.probe",
  hist: "mem2.hist",
  projectHist: (id: string) => `mem2.h.${id.slice(0, 120)}`,
};

/** The "remember here" switches. Absent means on; only an off switch is stored, so an app that never heard of them keeps remembering. */
export const OFF_KEY = {
  workspace: "mem2.off",
  project: (id: string) => `mem2.off.p.${id.slice(0, 120)}`,
};
