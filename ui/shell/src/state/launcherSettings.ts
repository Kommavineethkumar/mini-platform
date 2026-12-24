// What the person changed about the launcher (core setting `launcher`, CONTRACT § 3.17): aliases, hidden rows, pins and their
// own commands. Read at start, followed on `settings.changed` (the agent and other windows write it too), and written whole:
// the host checks it. The pins the bar already kept on this device move into it the first time.
import { effect, signal } from "@preact/signals";
import { NO_LAUNCHER_SETTINGS, changeLauncher, launcherRowOk, readLauncherSettings, type LauncherChange, type LauncherSettings } from "@mini/types/launcherSettings";
import { api, invalidateCoreSettingsCache } from "../api/client";
import { palettePins, replacePalettePins } from "../frame/palette/pins";
import { eventTaps, failToast, readSetting } from "./store";

export const LAUNCHER_KEY = "launcher";
export const launcherSettings = signal<LauncherSettings>(NO_LAUNCHER_SETTINGS);
/** Read at least once: until then nothing is written, so a slow start never replaces what is stored. */
let known = false;
/** This window hears no `settings.changed`, so an answer kept from before may be old: each read asks the host. */
let deaf = false;

/** Reads and writes of the setting go one after another, so none is built on what another is about to replace. */
let last: Promise<unknown> = Promise.resolve();
const inTurn = <T>(f: () => Promise<T>): Promise<T> => {
  const p = last.then(f);
  last = p.catch(() => {});
  return p;
};

const save = (next: LauncherSettings): Promise<unknown> => api.saveCoreSettings({ [LAUNCHER_KEY]: next });
/** What is stored, or null when nothing was yet. */
const stored = async (): Promise<LauncherSettings | null> => {
  if (deaf) invalidateCoreSettingsCache();
  const raw = readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, LAUNCHER_KEY, null);
  return raw ? readLauncherSettings(raw) : null;
};
/** Pins as the host keeps them: one it would refuse would make it refuse the whole write. */
const keepable = (pins: readonly string[]): string[] => pins.filter(launcherRowOk);

/** Read what is stored. `alone`: for the floating palette, whose window hears no settings change. */
export function loadLauncherSettings(alone = false): Promise<void> {
  if (alone) deaf = true;
  return inTurn(async () => {
    try {
      const s = await stored();
      const local = keepable(palettePins.peek());
      launcherSettings.value = s ?? { ...NO_LAUNCHER_SETTINGS, pins: local };
      if (s) replacePalettePins(s.pins);
      known = true;
      if (!s && local.length) await save(launcherSettings.peek());
    } catch { /* the host cannot be asked: what this window has stands */ }
  });
}

/** Store what `make` answers for what is stored now, or answer its sentence. On failure what was there comes back. */
const put = (make: (before: LauncherSettings) => LauncherSettings | string): Promise<string | null> => inTurn(async () => {
  let before: LauncherSettings;
  try { before = (await stored()) ?? launcherSettings.peek(); }
  catch { return "Mini could not read your command bar's settings, so it changed nothing. Try again."; }
  const next = make(before);
  if (typeof next === "string") return `${next[0]!.toUpperCase()}${next.slice(1)}.`;
  launcherSettings.value = next;
  replacePalettePins(next.pins);
  try { await save(next); known = true; return null; }
  catch (e) {
    launcherSettings.value = before;
    replacePalettePins(before.pins);
    failToast(e);
    return "Mini could not save that.";
  }
});

/**
 * Make `changes`, all or none, on what is stored now: another window or the agent may have changed it since this one read it.
 * Answers why not, in a sentence, or null once it is saved.
 */
export const changeLauncherSettings = (...changes: LauncherChange[]): Promise<string | null> => put((before) => {
  let next = before;
  for (const c of changes) {
    const r = changeLauncher(next, c);
    if (typeof r === "string") return r;
    next = r;
  }
  return next;
});

/** Everything the person changed about the launcher, gone (Settings › General). Answers why not, or null once it is saved. */
export const resetLauncherSettings = (): Promise<string | null> => put(() => NO_LAUNCHER_SETTINGS);

/** A row as it comes: neither hidden nor chosen to show. Answers why not, or null once it is saved. */
export const forgetLauncherRow = (row: string): Promise<string | null> => put((s) => ({ ...s, hidden: s.hidden.filter((r) => r !== row), shown: s.shown.filter((r) => r !== row) }));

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
    const was = launcherSettings.peek();
    const want = keepable(pins);
    if (!known || want.join("\n") === was.pins.join("\n")) return;
    launcherSettings.value = { ...was, pins: want };
    void inTurn(async () => {
      const next = { ...((await stored()) ?? launcherSettings.peek()), pins: want };
      launcherSettings.value = next;
      replacePalettePins(want); // a read that ended in between put the old ones back
      await save(next);
    }).catch(() => {});
  });
}
