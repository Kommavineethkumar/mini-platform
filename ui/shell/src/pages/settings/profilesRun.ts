// Settings profiles at work: what one can hold, what switching to it would change, and the switch with its Undo. They stand on the same
// list, look and undo as a settings file (settingsMove.ts), so what never goes in a file is not in a profile either.
import { newId } from "../../state/layout";
import { cleanName, editProfiles, settingsProfiles, type Profile } from "../../state/settingsProfiles";
import { compareSettings, looksSecret, type Compared, type HereSetting } from "./settingsFile";
import { bringBack, gatherSettings, lastBrought, undoBrought, whyNotHere, type Done, type Gathered } from "./settingsMove";

/**
 * A switch is one press, so a profile holds only what one press may change and Undo can put back: no Labs that ask for a yes of their own,
 * nothing that deletes a list when it is turned off, and no quicklinks, since one added later would be gone after a switch.
 */
export const canHold = (s: HereSetting): boolean => !looksSecret(s.value) && s.id !== "more/quicklinks" && !s.ask && !s.loses?.("off") && !s.loses?.(false);

const asFile = (p: Pick<Profile, "settings">) => p.settings.map((s) => ({ ...s, part: "" }));
/** The settings of this Mini, with those that only one of the profiles moves. */
export const gatherFor = (list: readonly Pick<Profile, "settings">[]): Promise<Gathered> => gatherSettings(list.flatMap(asFile));

export interface Look extends Compared { /** The parts of Settings it sets, in their order. */ sets: string[] }
/** What is not as the profile has it. */
export function lookAt(p: Pick<Profile, "settings">, { here, apps }: Gathered): Look {
  const can = new Map([...here].filter(([, s]) => canHold(s))), ids = new Set(p.settings.map((s) => s.id));
  const c = compareSettings({ settings: asFile(p) }, can, (s) => whyNotHere(s, apps));
  return { ...c, sets: [...new Set([...can.values()].filter((s) => ids.has(s.id)).map((s) => s.part))] };
}

/** `ids`: of the settings here, those that go in. */
export const holds = (here: ReadonlyMap<string, HereSetting>, ids: (s: HereSetting) => boolean): Profile["settings"] =>
  [...here.values()].filter((s) => canHold(s) && ids(s)).map(({ id, title, value }) => ({ id, title, value }));

export async function makeProfile(name: string, settings: Profile["settings"]): Promise<Profile> {
  const p: Profile = { id: newId(), name: cleanName(name), settings };
  await editProfiles((all) => ({ list: [...all.list, p], on: p.id }));
  return p;
}

/** A profile takes over how its settings are now. What is not on this computer stays in it as it was. */
export async function updateProfile(p: Profile): Promise<void> {
  const { here } = await gatherFor([p]);
  const settings = p.settings.map((s) => { const h = here.get(s.id); return h && canHold(h) ? { ...s, value: h.value } : s; });
  await editProfiles((all) => ({ ...all, list: all.list.map((x) => (x.id === p.id ? { ...x, settings } : x)) }));
}

export interface Switched extends Done { name: string; canUndo: boolean }
/** Sets what differs, or only `chosen`, and marks the profile as the one that is on. */
export async function switchTo(p: Profile, chosen?: ReadonlySet<string>, step?: (n: number, of: number) => void): Promise<Switched> {
  const g = await gatherFor([p]);
  const changes = lookAt(p, g).parts.flatMap((x) => x.changes).filter((c) => !chosen || chosen.has(c.id));
  const before = settingsProfiles.peek().on;
  const r = changes.length ? await bringBack(g.here, changes, Date.now(), (n) => step?.(n, changes.length), { id: p.id, name: p.name, ...(before ? { before } : {}) }) : { done: 0, failed: [], canUndo: false };
  if (r.done || !r.failed.length) await editProfiles((all) => ({ ...all, on: p.id }));
  return { ...r, name: p.name };
}

/** Undoes the last switch, or the last file, whichever came later. */
export async function undoSwitch(): Promise<Awaited<ReturnType<typeof undoBrought>>> {
  const from = lastBrought()?.profile, r = await undoBrought();
  // Marked again as it was, unless another one was switched to since.
  if (from && !r.failed.length) await editProfiles((all) => (all.on !== from.id ? all : { list: all.list, ...(from.before ? { on: from.before } : {}) }));
  return r;
}

const n = (k: number) => (k === 1 ? "1 setting" : `${k} settings`);
export const switchedWords = (r: Switched): string => [
  r.done ? `${r.name} is on. ${n(r.done)} changed.` : r.failed.length ? `Mini could not switch to ${r.name}.` : `${r.name} is on. Everything was like this already.`,
  r.failed.length ? `${n(r.failed.length)} could not be changed.` : "",
].filter(Boolean).join(" ");
export const undoneWords = (r: Done & { stayed: number }): string => [
  r.done ? `${n(r.done)} ${r.done === 1 ? "is" : "are"} as before.` : "Nothing had to be put back.",
  r.stayed ? `${n(r.stayed)} you changed since then stayed.` : "",
  r.failed.length ? `${n(r.failed.length)} could not be put back.` : "",
].filter(Boolean).join(" ");
