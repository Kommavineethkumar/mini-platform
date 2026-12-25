// The theme pack and the named layouts are kept on each device, so a backup of the host would not have them. The main window
// leaves a copy with the host, in one core setting that nothing else reads. It is taken over only when a restore brought it
// (`data.restored` with `deviceLook`), and only where this device has nothing of its own; undoing the restore takes it out again.
import { effect } from "@preact/signals";
import { api } from "../api/client";
import type { MiniEvent } from "@mini/types";
import { bringSavedLayouts, dropSavedLayouts, savedLayouts } from "./savedLayouts";
import { eventTaps, relaySessionId } from "./store";
import { PACK_LS, addUserPack, dropUserPack, packFile, setThemePack, themePackPref, userPacks } from "./themePack";

export const DEVICE_LOOK_KEY = "shell.deviceLook";
/** What the last restore brought, until it is undone or another one comes. */
const CAME_LS = "mini.deviceLook.came";
const SAVE_AFTER_MS = 3000;
/** The host keeps a copy of at most 512 KB in a backup; a larger one is not worth sending. */
const MOST = 400 * 1024;

interface Look { pack: string | null; packs: unknown[]; layouts: unknown[] }
interface Came { pack: string | null; packs: string[]; layouts: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asLook = (v: unknown): Look | null => (isObj(v) ? { pack: typeof v.pack === "string" ? v.pack : null, packs: list(v.packs), layouts: list(v.layouts) } : null);
const copyNow = (): Look => ({ pack: themePackPref.value, packs: userPacks.value.map(packFile), layouts: savedLayouts.value });
const empty = (l: Look): boolean => l.pack === null && !l.packs.length && !l.layouts.length;

const readCame = (): Came | null => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CAME_LS) ?? "null");
    return isObj(v) ? { pack: typeof v.pack === "string" ? v.pack : null, packs: list(v.packs).map(String), layouts: list(v.layouts).map(String) } : null;
  } catch { return null; }
};
const writeCame = (c: Came | null): void => { try { if (c) localStorage.setItem(CAME_LS, JSON.stringify(c)); else localStorage.removeItem(CAME_LS); } catch { /* private mode: the undo leaves them */ } };

/** Take over what a restore brought. Each part is checked where it is read, as one from a file is. */
export function takeLook(raw: unknown): void {
  const look = asLook(raw);
  if (!look) return;
  const id = (file: unknown): string => (isObj(file) && isObj(file.theme) && typeof file.theme.id === "string" ? file.theme.id : "");
  const packs = look.packs.filter((file) => !userPacks.peek().some((p) => p.id === id(file)) && addUserPack(file).ok).map(id);
  let pack: string | null = null;
  if (look.pack && themePackPref.peek() === null) {
    pack = look.pack;
    // A pack that came as an app is not here before that app is: the choice waits for it (themePack.ts `setInstalledPacks`).
    if (!setThemePack(pack)) try { localStorage.setItem(PACK_LS, JSON.stringify(pack)); } catch { /* private mode */ }
  }
  writeCame({ pack, packs, layouts: bringSavedLayouts(look.layouts) });
}

/** The restore was undone: what it brought goes, unless another pack was chosen since. */
export function giveLookBack(): void {
  const came = readCame();
  if (!came) return;
  if (came.pack && (themePackPref.peek() === came.pack || themePackPref.peek() === null)) setThemePack(null);
  for (const id of came.packs) dropUserPack(id);
  dropSavedLayouts(came.layouts);
  writeCame(null);
}

let started = false;
export function startDeviceLook(): void {
  // The screen of a phone or another computer that looks in is not this Mini's own.
  if (started || relaySessionId.peek()) return;
  started = true;
  let known = "", timer: ReturnType<typeof setTimeout> | undefined;
  const read = async (): Promise<unknown> => ((await api.coreSettings()) as Record<string, unknown>)[DEVICE_LOOK_KEY];
  const save = async () => {
    const now = copyNow(), text = JSON.stringify(now);
    if (text === known || (!known && empty(now)) || text.length > MOST) return;
    try { await api.saveCoreSettings({ [DEVICE_LOOK_KEY]: empty(now) ? null : now }); known = empty(now) ? "" : text; } catch { /* offline: the next change tries again */ }
  };
  void read().then((v) => { known = v ? JSON.stringify(asLook(v)) : ""; }, () => {}).then(() => {
    effect(() => { copyNow(); clearTimeout(timer); timer = setTimeout(() => void save(), SAVE_AFTER_MS); });
  });
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "data.restored" || (ev as { deviceLook?: unknown }).deviceLook !== true) return;
    clearTimeout(timer);
    if ((ev as { undone?: unknown }).undone === true) { giveLookBack(); known = JSON.stringify(copyNow()); return; }
    void read().then((v) => { known = JSON.stringify(asLook(v)); takeLook(v); }, () => {});
  });
}
