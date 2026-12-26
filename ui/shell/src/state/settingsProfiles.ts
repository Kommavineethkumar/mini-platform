// Settings profiles: named sets of settings, such as Work and Evening, kept with Mini's own settings (`settings.profiles`) so every window
// has the same ones. What is in one, and switching, is in pages/settings/profilesRun.ts; this is the list, and which one is on.
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { eventTaps, readSetting } from "./store";

export const PROFILES_KEY = "settings.profiles";
export const PROFILES_MOST = 12, PROFILE_NAME_MOST = 40;
const MOST_SETTINGS = 1500;
export interface ProfileSetting { id: string; title: string; value: string | number | boolean | readonly unknown[] | Readonly<Record<string, unknown>> }
export interface Profile { id: string; name: string; settings: readonly ProfileSetting[] }
export interface Profiles { list: readonly Profile[]; /** The one switched to last. */ on?: string }

const NONE: Profiles = { list: [] };
const isValue = (v: unknown): v is ProfileSetting["value"] => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (!!v && typeof v === "object");

/** What is stored, with anything that is not a profile left out. */
export function parseProfiles(raw: unknown): Profiles {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list: Profile[] = [];
  for (const one of Array.isArray(o.list) ? o.list : []) {
    const p = (one && typeof one === "object" ? one : {}) as Record<string, unknown>;
    if (list.length >= PROFILES_MOST || typeof p.id !== "string" || !p.id || list.some((x) => x.id === p.id) || typeof p.name !== "string" || !p.name.trim() || !Array.isArray(p.settings)) continue;
    const settings = p.settings.slice(0, MOST_SETTINGS).flatMap((s: Partial<ProfileSetting> | null): ProfileSetting[] => (s && typeof s.id === "string" && isValue(s.value) ? [{ id: s.id, title: typeof s.title === "string" ? s.title : s.id, value: s.value }] : []));
    list.push({ id: p.id, name: cleanName(p.name), settings });
  }
  return { list, ...(typeof o.on === "string" && list.some((p) => p.id === o.on) ? { on: o.on } : {}) };
}

export const cleanName = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, PROFILE_NAME_MOST).trim();
/** Why a profile cannot have this name, or undefined. `id`: the one that is being renamed. */
export function nameTaken(name: string, list: readonly Profile[], id?: string): string | undefined {
  const n = cleanName(name).toLocaleLowerCase();
  return n && list.some((p) => p.id !== id && p.name.toLocaleLowerCase() === n) ? `You already have a profile called ${cleanName(name)}.` : undefined;
}
/** "Work copy", then "Work copy 2". A long name is cut, so the copy still says that it is one. */
export function copyName(name: string, list: readonly Profile[]): string {
  for (let n = 1; ; n++) {
    const end = n === 1 ? " copy" : ` copy ${n}`, next = `${name.slice(0, PROFILE_NAME_MOST - end.length).trimEnd()}${end}`;
    if (!nameTaken(next, list)) return next;
  }
}

export const settingsProfiles = signal<Profiles>(NONE);
export async function loadProfiles(): Promise<Profiles> {
  const core = await api.coreSettings().catch(() => undefined);
  if (core) { const next = parseProfiles(readSetting<unknown>(core, PROFILES_KEY, undefined)); if (JSON.stringify(next) !== JSON.stringify(settingsProfiles.peek())) settingsProfiles.value = next; }
  return settingsProfiles.peek();
}

let turn: Promise<unknown> = Promise.resolve();
/** Changes the list, on what is stored now, one change after the other. Throws when it could not be saved. */
export function editProfiles(change: (p: Profiles) => Profiles): Promise<Profiles> {
  const run = turn.then(async () => {
    const now = parseProfiles(readSetting<unknown>(await api.coreSettings(), PROFILES_KEY, undefined)), next = parseProfiles(change(now));
    await api.saveCoreSettings({ [PROFILES_KEY]: next });
    settingsProfiles.value = next;
    return next;
  });
  turn = run.catch(() => undefined);
  return run;
}

let following = false;
/** Reads the list once, and again when a setting changes in this or another window. */
export function followProfiles(): void {
  if (following) return;
  following = true;
  void loadProfiles();
  let wait: ReturnType<typeof setTimeout> | undefined;
  eventTaps.add((ev) => { if (ev.type === "settings.changed") { clearTimeout(wait); wait = setTimeout(() => void loadProfiles(), 300); } });
}
