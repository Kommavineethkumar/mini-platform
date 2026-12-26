// The settings the launcher's rows need and no signal of the shell holds: the core settings themselves, and what the host says
// of running in the background. Read each time the launcher opens, never polled. The floating launcher is a window of its own
// that hears no settings change, so it also takes up what other windows chose meanwhile.
import { signal } from "@preact/signals";
import { api, invalidateCoreSettingsCache } from "../../api/client";
import { getSetting, saveSetting, withSetting } from "../../pages/settings/core";
import { FINISHED_SOUND_KEY, finishedSound } from "../../state/agentAttention";
import { applyAudienceSettings } from "../../state/audience";
import { backgroundOf, type BackgroundInfo } from "../../state/backgroundLogic";
import { isDesktop } from "../../state/popWindows";
import { applyProactiveSettings } from "../../state/proactive";
import { failToast, syncCoreSettings } from "../../state/store";

type Core = Record<string, unknown>;
const coreSaved = signal<Core | null>(null);
/** What the host says runs with no window; null until read, and outside the desktop app. */
export const backgroundNow = signal<BackgroundInfo | null>(null);

export const coreRead = (): boolean => coreSaved.value !== null;
export const coreNow = <T,>(key: string, fallback: T): T => getSetting<T>(coreSaved.value ?? undefined, key, fallback);

export const keepFailed = (e: unknown): false => { failToast(e); return false; };

/** Save one core setting, as Settings does. The row shows it at once, and the earlier choice comes back if it was not kept. */
export async function keepCore(key: string, value: unknown): Promise<boolean> {
  const before = coreSaved.peek();
  coreSaved.value = withSetting(before ?? {}, key, value);
  try { await saveSetting(key, value); return true; } catch (e) { coreSaved.value = before; return keepFailed(e); }
}

const loadBackground = async () => { if (isDesktop()) backgroundNow.value = backgroundOf(await api.background()); };
/** Save a switch of General › Background; what is then in force is the host's to say. */
export async function keepBackground(patch: Record<string, boolean>): Promise<boolean> {
  try { await api.saveCoreSettings(patch); await loadBackground(); return true; } catch (e) { return keepFailed(e); }
}

let turn = 0;
/** Read everything again. `floating`: this window hears no change by itself. */
export async function loadSettingFacts(floating: boolean): Promise<void> {
  const mine = ++turn;
  if (floating) invalidateCoreSettingsCache();
  void loadBackground().catch(() => { /* its rows are left out */ });
  try {
    const cs = await api.coreSettings();
    if (mine !== turn) return;
    coreSaved.value = cs;
    if (!floating) return;
    await syncCoreSettings();
    applyProactiveSettings(cs);
    applyAudienceSettings(cs);
    finishedSound.value = getSetting<unknown>(cs, FINISHED_SOUND_KEY, false) === true;
  } catch { /* offline: a row whose value is not known opens Settings */ }
}

/** Nothing is known: Mini is locked, or a test starts. */
export function forgetSettingFacts(): void {
  turn++;
  coreSaved.value = null;
  backgroundNow.value = null;
}
