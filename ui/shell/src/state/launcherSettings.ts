// What the person changed about the launcher (core setting `launcher`, CONTRACT § 3.17): aliases, hidden rows, pins and their
// own commands. Read at start, followed on `settings.changed` (the agent and other windows write it too), and written whole:
// the host checks it. The pins the bar already kept on this device move into it the first time.
import { effect, signal } from "@preact/signals";
import { NO_LAUNCHER_SETTINGS, changeLauncher, readLauncherSettings, type LauncherChange, type LauncherSettings } from "@mini/types/launcherSettings";
import { api } from "../api/client";
import { palettePins, replacePalettePins } from "../frame/palette/pins";
import { eventTaps, failToast, readSetting } from "./store";

export const LAUNCHER_KEY = "launcher";
export const launcherSettings = signal<LauncherSettings>(NO_LAUNCHER_SETTINGS);
/** Read at least once: until then nothing is written, so a slow start never replaces what is stored. */
let known = false;

const save = (next: LauncherSettings): Promise<unknown> => api.saveCoreSettings({ [LAUNCHER_KEY]: next });

/** Read what is stored. Also for the floating palette, whose window hears no settings change. */
export async function loadLauncherSettings(): Promise<void> {
  try {
    const raw = readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, LAUNCHER_KEY, null);
    const s = readLauncherSettings(raw);
    const first = !raw;
    const local = palettePins.peek();
    launcherSettings.value = first && local.length ? { ...s, pins: [...local] } : s;
    if (!first) replacePalettePins(s.pins);
    known = true;
    if (first && local.length) await save(launcherSettings.peek());
  } catch { /* the host cannot be asked: what this window has stands */ }
}

/** Make `changes`, all or none. Answers why not, in a sentence, or null once it is saved. */
export async function changeLauncherSettings(...changes: LauncherChange[]): Promise<string | null> {
  const before = launcherSettings.peek();
  let next = before;
  for (const c of changes) {
    const r = changeLauncher(next, c);
    if (typeof r === "string") return `${r[0]!.toUpperCase()}${r.slice(1)}.`;
    next = r;
  }
  launcherSettings.value = next;
  replacePalettePins(next.pins);
  try { await save(next); return null; }
  catch (e) {
    launcherSettings.value = before;
    replacePalettePins(before.pins);
    failToast(e);
    return "Mini could not save that.";
  }
}

let wired = false;
/** Once per window. */
export function wireLauncherSettings(): void {
  if (wired) return;
  wired = true;
  void loadLauncherSettings();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(LAUNCHER_KEY)) void loadLauncherSettings();
  });
  // A pin made where it always was (the bar's ⌘⇧P, Settings) goes along.
  effect(() => {
    const pins = palettePins.value;
    if (known && pins.join("\n") !== launcherSettings.peek().pins.join("\n")) {
      launcherSettings.value = { ...launcherSettings.peek(), pins: [...pins] };
      void save(launcherSettings.peek()).catch(() => {});
    }
  });
}
