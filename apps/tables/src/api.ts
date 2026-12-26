// What the view needs from Mini: the workspace of the moment, its own storage, and the desk each workspace has.
import { mini } from "@mini/sdk";
import { capBack, capLost, Gate, refusedAccess } from "./access";
import { Asker } from "./asker";
import { Desk } from "./desk";
import type { Disk } from "./disk";
import { hostDisk } from "./hostDisk";
import { hostModel } from "./hostModel";
import { Keep, type Store } from "./keep";

export const workspaceNow = (): string | undefined => { try { return mini.context?.workspace || undefined; } catch { return undefined; } };

const store: Store = {
  get: (key, ws) => mini.kv.get(key, ws),
  set: (key, value, ws) => mini.kv.set(key, value, ws),
  delete: (key, ws) => mini.kv.delete(key, ws),
  compareExchange: async (key, expected, replacement, ws) => mini.kv.compareExchange?.(key, expected, replacement, ws),
  getPrefix: async (prefix, limit, ws) => {
    if (mini.kv.getPrefix) return mini.kv.getPrefix(prefix, limit, ws);
    const keys = (await mini.kv.list(prefix)).slice(0, limit);
    return Promise.all(keys.map(async (key) => ({ key, value: await mini.kv.get(key, ws) })));
  },
};

/** 03/04/2026 the way this person writes dates: is the day first? */
export const dayFirst = (): boolean => {
  try { return new Intl.DateTimeFormat().formatToParts(new Date(2026, 3, 3)).find((p) => p.type === "day" || p.type === "month")?.type === "day"; } catch { return true; }
};

/** The button of the toast on screen: the shell sends back only its label, and only the last toast can be pressed. */
let button: { label: string; act: () => void } | undefined;
export const listenToasts = (): (() => void) => mini.on("command", ({ name, args }) => {
  const pressed = button;
  if (name !== "toast.action" || !pressed || (args as { action?: unknown } | undefined)?.action !== pressed.label) return;
  button = undefined;
  pressed.act();
});

export interface Place { workspace: string | undefined; desk: Desk; asker: Asker; disk: Disk; keep: Keep; gate: Gate; /** This workspace's storage, for the tables that follow a page (Followed.tsx). */ links: Store; /** A line with an Undo on it. */ undo(text: string, act: () => void): void }
const door = hostModel();
const places = new Map<string | undefined, Place>();

/** Everything of one workspace. Going to another and back finds the open files as they were left. */
export function placeOf(workspace: string | undefined): Place {
  const have = places.get(workspace);
  if (have) return have;
  const gate = new Gate({ context: () => workspace, same: (a, b) => a === b });
  const real = hostDisk(workspace), keep = new Keep(store, workspace);
  // A refusal for want of a grant closes the gate, whichever call met it.
  const watched = <A extends unknown[], T>(fn: (...a: A) => Promise<T>) => async (...a: A): Promise<T> => {
    const { seq } = gate;
    try { return await fn(...a); } catch (e) { if (refusedAccess(e)) gate.refused(seq); throw e; }
  };
  const disk: Disk = {
    stat: watched(real.stat), read: watched(real.read), list: watched(real.list), create: watched(real.create),
    append: watched(real.append), rename: watched(real.rename), remove: real.remove,
  };
  const toast = (text: string, label?: string, act?: () => void): void => { button = label && act ? { label, act } : undefined; mini.ui.toast(text, label); };
  const desk = new Desk({
    disk, keep, dayFirst: dayFirst(), toast,
    toastError: (text) => mini.ui.toastError(text),
    quiet: () => typeof document === "undefined" || !document.querySelector(".tb-field.open"),
  });
  gate.subscribe(() => { desk.folderTaken = gate.closed; });
  const place = { workspace, desk, asker: new Asker({ desk, door }), disk, keep, gate, links: { ...store, getPrefix: (p: string, n?: number) => store.getPrefix(p, n, workspace) }, undo: (text: string, act: () => void) => toast(text, "Undo", act) };
  places.set(workspace, place);
  return place;
}
export const everyPlace = (): Place[] => [...places.values()];
/** For tests: a new page. */
export const forgetPlaces = (): void => { places.clear(); button = undefined; };
export { capBack, capLost };
