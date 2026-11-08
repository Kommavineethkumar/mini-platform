// Start page (Settings > General, general.startPage): what the choices are and what each one opens.
// Pure and import-free so Settings and the shell's boot share it and it can be tested without the host.
// The Dashboard is a normal app (`app:dev.mini.dashboard`); the host picks it for a fresh profile and the
// organisation can fix it (`dashboard.startPage`, D4), in which case it reports `general.startPageLocked`.

export const DASHBOARD_APP_ID = "dev.mini.dashboard";
export const DASHBOARD_START = `app:${DASHBOARD_APP_ID}`;

export type StartOption = { value: string; label: string };
export type StartTarget = { kind: "library" } | { kind: "app"; appId: string } | null;

/** "Where I left off", Library, the Dashboard (when installed, always right after Library), then the other apps. */
export function startOptions(apps: ReadonlyArray<{ id: string; name: string }>): StartOption[] {
  const dash = apps.find((a) => a.id === DASHBOARD_APP_ID);
  return [
    { value: "restore", label: "Where I left off" },
    { value: "library", label: "Library" },
    ...(dash ? [{ value: DASHBOARD_START, label: dash.name }] : []),
    ...apps.filter((a) => a.id !== DASHBOARD_APP_ID).map((a) => ({ value: `app:${a.id}`, label: a.name })),
  ];
}

/** What to open once at start. `restore`, the host's `home` and an app that is gone open nothing extra. */
export function startTarget(start: unknown, hasApp: (id: string) => boolean): StartTarget {
  if (start === "library") return { kind: "library" };
  if (typeof start === "string" && start.startsWith("app:") && hasApp(start.slice(4))) return { kind: "app", appId: start.slice(4) };
  return null;
}
