// What the person chose for "Right now" (state/now.ts): what the top bar shows, and what they pinned. Apart from what is running, so the
// "In progress" page and its order (state/inProgress.ts) read the same pins without the rest.
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { NOW_DEFAULT, hideApp, isDefault, keepInBar, moveGroup, readPrefs, showGroup, type NowGroup, type NowPrefs } from "./nowModel";
import { PREVIEW } from "./packPreview";
import { readSetting } from "./store";

export const NOW_KEY = "mini.now.v1";
export const keptPrefs = (raw: string | null): NowPrefs => { try { return readPrefs(raw ? JSON.parse(raw) : null); } catch { return readPrefs(null); } };
const stored = (): NowPrefs => { try { return keptPrefs(localStorage.getItem(NOW_KEY)); } catch { return readPrefs(null); } };
/** The host keeps it (`topbar.now`), so every window and every device on this Mini shows the same bar and a backup has it; a copy here is for
 *  the first draw. What is kept in the bar for as long as it runs (`pins`) stays on this device. */
export const nowPrefs = signal<NowPrefs>(stored());
export const NOW_SETTING = "topbar.now";
const shared = ({ pins: _, ...rest }: NowPrefs): Omit<NowPrefs, "pins"> => rest;
/** Saves on their way: what the host says meanwhile is older than what is on screen. */
let saving = 0;
function keep(next: NowPrefs): void {
  nowPrefs.value = next;
  if (PREVIEW) return;
  try { localStorage.setItem(NOW_KEY, JSON.stringify(next)); } catch { /* private mode: until this window closes */ }
}
function send(p: NowPrefs): void {
  if (PREVIEW) return;
  saving++;
  void api.saveCoreSettings({ [NOW_SETTING]: shared(p) }).catch((e) => console.warn("[mini] could not save topbar.now", e)).finally(() => { saving--; });
}
function save(next: NowPrefs): void {
  const before = JSON.stringify(shared(nowPrefs.peek()));
  keep(next);
  if (JSON.stringify(shared(next)) !== before) send(next);
}
/** Take what the host has. A choice made before the host kept any goes to it once. */
export async function pullPrefs(): Promise<void> {
  try {
    const raw = readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, NOW_SETTING, null);
    if (saving > 0) return;
    const here = nowPrefs.peek();
    if (raw === null || typeof raw !== "object") { if (!isDefault(here)) send(here); return; }
    const next = { ...readPrefs(raw), pins: here.pins };
    if (JSON.stringify(next) !== JSON.stringify(here)) keep(next);
  } catch { /* offline: what this device has stays */ }
}
export const setNow = (patch: Partial<Pick<NowPrefs, "most" | "icons" | "soon">>): void => save({ ...nowPrefs.peek(), ...patch });
export const setGroupShown = (g: NowGroup, on: boolean): void => save(showGroup(nowPrefs.peek(), g, on));
export const setGroupPlace = (g: NowGroup, to: number): void => save(moveGroup(nowPrefs.peek(), g, to));
export const setAppHidden = (appId: string, on: boolean): void => save(hideApp(nowPrefs.peek(), appId, on));
export const setKept = (key: string, on: boolean): void => save(keepInBar(nowPrefs.peek(), key, on));
export const resetNow = (): void => save({ ...NOW_DEFAULT, pins: nowPrefs.peek().pins });
