// The code of a main or runtime window (frame/WindowApp.tsx), loaded apart from the entry so the auxiliary windows
// (`?palette=1`, `?menubar=1`, `?island=1`) never fetch it. main.tsx starts the load before anything renders, so it runs
// alongside the host bootstrap rather than after it.
import { signal } from "@preact/signals";
import { hooks } from "./state/store";

type WindowModule = typeof import("./frame/WindowApp");
/** The loaded module, or null while it is on its way. */
export const windowModule = signal<WindowModule | null>(null);
/** Why the module could not be loaded (the app shows it with a way to try again). */
export const windowModuleError = signal<string | null>(null);

let loading: Promise<WindowModule> | null = null;
/** Load the window's code once and install its store hooks. A failed load can be asked for again. */
export function loadWindowModule(): Promise<WindowModule> {
  if (loading) return loading;
  // An event that reaches the store before the frame layer has loaded is handed over once it has, not dropped.
  const early = { uiInvoke: hooks.uiInvoke, afterApps: hooks.afterApps, pushSettings: hooks.pushSettings };
  const p: Promise<WindowModule> = import("./frame/WindowApp").then((m) => {
    m.installWindow();
    windowModuleError.value = null;
    windowModule.value = m;
    return m;
  });
  const later = <A extends unknown[]>(pick: () => (...a: A) => void) => {
    const deferred = (...a: A) => { void p.then(() => { const now = pick(); if (now !== deferred) now(...a); }, () => {}); };
    return deferred;
  };
  hooks.uiInvoke = later(() => hooks.uiInvoke);
  hooks.afterApps = later(() => hooks.afterApps);
  hooks.pushSettings = later(() => hooks.pushSettings);
  p.catch((e: unknown) => {
    Object.assign(hooks, early);
    loading = null;
    windowModuleError.value = e instanceof Error ? e.message : String(e);
  });
  loading = p;
  return p;
}
