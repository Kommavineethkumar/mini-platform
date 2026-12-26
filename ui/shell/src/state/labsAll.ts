// One switch for all of Labs (Settings › Labs, pages/settings/LabsAll.tsx): which labs it turns, what it remembers so that turning it off
// puts the person's own choices back, and the save itself. `labs.all` holds only that memory: every lab still has its own setting, and
// everything that reads a lab reads that one. Labs that ask for their own yes (state/labAsks.ts) are never turned from here.
import { api } from "../api/client";
import { labAsks } from "./labAsks";
import { labById, labCameOn, noteCoreLab, type Lab, type LabId } from "./labs";

export const LABS_ALL_KEY = "labs.all";

/** What the switch turned on, so that turning it off turns off those and leaves the rest. */
export interface AllOn { turned: readonly LabId[] }

export function readAllOn(v: unknown): AllOn | null {
  const turned = v && typeof v === "object" ? (v as { turned?: unknown }).turned : undefined;
  return Array.isArray(turned) ? { turned: turned.filter((id): id is LabId => typeof id === "string" && !!labById(id as LabId)) } : null;
}

/** Each lab to turn on or off, or (null) one that comes with another lab and follows it again. */
export type Moves = ReadonlyMap<Lab, boolean | null>;

/** The labs one press turns: here, and with nothing more to say yes to. */
export const labsForAll = (labs: readonly Lab[], here: (lab: Lab) => boolean): Lab[] => labs.filter((l) => !labAsks(l.id) && here(l));

/** What turning everything on moves. A lab another one brings comes on with it, unless the person turned that one off by itself. */
export function movesOn(labs: readonly Lab[], isOn: (lab: Lab) => boolean, own: ReadonlySet<LabId>): Moves {
  const off = labs.filter((l) => !isOn(l)), ids = new Set(off.map((l) => l.id));
  return new Map(off.filter((l) => !(l.comesWith && !own.has(l.id) && ids.has(l.comesWith))).map((l) => [l, true]));
}

/** What a lab's switch goes back to when it is put back to how Mini came. */
export const asItCame = (lab: Lab): boolean | null => (lab.comesWith ? null : lab.defaultOn === true);

/**
 * What turning everything off moves: the ones the switch turned on and that are still on. With no memory of that (a person turned each
 * one on by hand), every lab goes back to how Mini came.
 */
export function movesOff(labs: readonly Lab[], isOn: (lab: Lab) => boolean, all: AllOn | null): Moves {
  const turned = all && new Set(all.turned);
  return new Map(labs.filter((l) => (turned ? turned.has(l.id) && isOn(l) : isOn(l) !== labCameOn(l))).map((l) => [l, turned ? false : asItCame(l)]));
}

export interface Saved { done: Lab[]; failed: { lab: Lab; error: unknown }[] }
type Obj = Record<string, unknown>;

/** The settings of `patch` as the host keeps them: flat, or inside one `labs` object when it has one. */
function coreShape(now: Obj, patch: Obj): Obj {
  const nested = now.labs;
  if (!nested || typeof nested !== "object" || Array.isArray(nested)) return patch;
  const out: Obj = {}, inside: Obj = { ...(nested as Obj) };
  for (const [key, value] of Object.entries(patch)) if (key in now) out[key] = value; else inside[key.slice("labs.".length)] = value;
  return { ...out, labs: inside };
}
/** Save core settings in one go. */
async function saveCore(patch: Obj): Promise<void> {
  await api.saveCoreSettings(coreShape((await api.coreSettings()) as Obj, patch));
}

/**
 * Turn many labs in one request for Mini's own and one for each app, instead of one for each lab. `all` is saved first, with Mini's own
 * labs, so what was turned on is known also when Mini closes half way. A copy of an app older than one of its labs refuses the whole
 * request (`tooOld`), so that app's labs are then saved one by one and only the unknown ones stay behind.
 */
export async function saveLabs(moves: Moves, all: AllOn | null, tooOld: (e: unknown) => boolean): Promise<Saved> {
  const done: Lab[] = [], failed: Saved["failed"] = [];
  const core = [...moves].filter(([l]) => l.switch.kind === "core");
  await saveCore({ ...Object.fromEntries(core.map(([l, on]) => [l.switch.key, on])), [LABS_ALL_KEY]: all });
  for (const [lab, on] of core) { noteCoreLab(lab, on === true); done.push(lab); }
  const apps = new Map<string, [Lab, boolean | null][]>();
  for (const move of moves) {
    const s = move[0].switch;
    if (s.kind === "app") apps.set(s.app, [...(apps.get(s.app) ?? []), move]);
  }
  const save = async (app: string, some: [Lab, boolean | null][]): Promise<void> => {
    try {
      await api.saveSettings(app, Object.fromEntries(some.map(([l, on]) => [l.switch.key, on])));
      done.push(...some.map(([l]) => l));
    } catch (error) {
      if (some.length > 1 && tooOld(error)) for (const one of some) await save(app, [one]);
      else failed.push(...some.map(([lab]) => ({ lab, error })));
    }
  };
  for (const [app, some] of apps) await save(app, some);
  return { done, failed };
}
/** Keep, change or (null) forget what the switch turned on. */
export const saveAllOn = (all: AllOn | null): Promise<void> => saveCore({ [LABS_ALL_KEY]: all });
