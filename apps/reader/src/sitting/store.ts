// Where the ribbons of "Read to here" (Labs) are kept: one record a workspace, in the Reader's own storage on this device. Each
// change is made on top of what is stored now, one after another, so that two Reader panes keep each other's.
import { mini } from "@mini/sdk";
import { keepSitting, readSittings, sitKey, sittingPath, writeSittings, type Planned, type Sitting } from "./model";
import { mustRead, onTop } from "../stored";
import { NO_PACE, PACE_KEY, readPace, type Pace } from "./pace";

export const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };

export const loadSittings = async (workspace: string): Promise<Sitting[]> => readSittings(await mini.kv.get(sitKey(workspace), workspace));

let writes: Promise<unknown> = Promise.resolve();
function change(workspace: string, fn: (items: Sitting[]) => Sitting[]): Promise<void> {
  const done = writes.then(() => onTop(mini.kv, sitKey(workspace), workspace, (raw) => { mustRead(raw); return writeSittings(fn(readSittings(raw))); }));
  writes = done.catch(() => { /* the next one still goes */ });
  return done;
}
export const saveSitting = (workspace: string, sitting: Sitting): Promise<void> => change(workspace, (items) => keepSitting(items, sitting));
/** A time that Schedule gave once the person was elsewhere: it goes to the sitting it was asked for, if that is still kept. */
export const savePlanned = (workspace: string, id: string, event: Planned): Promise<void> => change(workspace, (items) => items.map((s) => (s.id === id ? { ...s, event } : s)));

/** The PDF of the sitting an event was made for, in the workspace in front; null when it is not kept, or the workspace changed meanwhile. */
export async function pathOfSitting(id: string): Promise<string | null> {
  const workspace = workspaceNow();
  const path = workspace ? sittingPath(await loadSittings(workspace), id) : null;
  return workspace === workspaceNow() ? path : null;
}

export const loadPace = async (): Promise<Pace> => { try { return readPace(await mini.kv.get(PACE_KEY)); } catch { return NO_PACE; } };
export const savePace = (p: Pace): void => { void Promise.resolve().then(() => mini.kv.set(PACE_KEY, p)).catch(() => { /* learnt again next time */ }); };
