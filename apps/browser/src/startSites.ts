// New Tab's kept and taken-off sites, stored for the person in this workspace (core/startSites.ts holds the rules).
import { signal } from "@preact/signals";
import { NO_START_SITES, readStartSites, type StartSites } from "./core/startSites";
import { mini } from "./mini";

export const START_SITES_KEY = "browser.startSites";
export const startSites = signal<StartSites>(NO_START_SITES);

/** Reads and writes go one after the other, so two quick choices both stay. */
let line: Promise<unknown> = Promise.resolve();
const inLine = <T,>(run: () => Promise<T>): Promise<T> => {
  const next = line.then(run, run);
  line = next.catch(() => {});
  return next;
};

/** Read again each time New Tab opens: another Browser view may have changed it. */
export const loadStartSites = (): Promise<void> => inLine(async () => {
  const workspace = mini.context?.workspace;
  const read = await mini.kv.get<unknown>(START_SITES_KEY).then(readStartSites, () => undefined);
  if (read && mini.context?.workspace === workspace && JSON.stringify(read) !== JSON.stringify(startSites.peek())) startSites.value = read;
});

/** Change what is stored now, not what this view last saw. False when it could not be saved; nothing changes on screen then. */
export const changeStartSites = (change: (s: StartSites) => StartSites): Promise<boolean> => inLine(async () => {
  const workspace = mini.context?.workspace;
  try {
    const next = change(readStartSites(await mini.kv.get<unknown>(START_SITES_KEY)));
    if (mini.context?.workspace !== workspace) return false;
    await mini.kv.set(START_SITES_KEY, next, workspace);
    if (mini.context?.workspace === workspace) startSites.value = next;
    return true;
  } catch { return false; }
});
