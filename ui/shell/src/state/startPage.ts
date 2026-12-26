// Start page (Settings > General, general.startPage): what the choices are and what each one opens.
// Pure and import-free so Settings and the shell's boot share it and it can be tested without the host.
// The Dashboard is a normal app (`app:dev.mini.dashboard`); the host picks it for a fresh profile and the
// organisation can fix it (`dashboard.startPage`, D4), in which case it reports `general.startPageLocked`.

import * as MINI from "@mini/types/appIds";

export const DASHBOARD_APP_ID = MINI.dashboard;
export const DASHBOARD_START = `app:${DASHBOARD_APP_ID}`;
/** "New tab" (flow ACC-22): the Browser opens with a blank tab of its own, ready to type into. */
export const BROWSER_APP_ID = MINI.browser;
export const NEW_TAB_START = "newtab";

export type StartOption = { value: string; label: string };
export type StartTarget = { kind: "library" } | { kind: "app"; appId: string } | { kind: "newtab"; appId: string } | null;

/**
 * "Where I left off", Library, the Dashboard (when installed, always right after Library), New tab (when the Browser is
 * installed), then the other apps.
 */
export function startOptions(apps: ReadonlyArray<{ id: string; name: string }>): StartOption[] {
  const dash = apps.find((a) => a.id === DASHBOARD_APP_ID);
  const browser = apps.some((a) => a.id === BROWSER_APP_ID);
  return [
    { value: "restore", label: "Where I left off" },
    { value: "library", label: "Library" },
    ...(dash ? [{ value: DASHBOARD_START, label: dash.name }] : []),
    ...(browser ? [{ value: NEW_TAB_START, label: "New tab" }] : []),
    ...apps.filter((a) => a.id !== DASHBOARD_APP_ID).map((a) => ({ value: `app:${a.id}`, label: a.name })),
  ];
}

/** How a start page reads in a sentence: an option's label, with the host's `home` read as New tab (as the org's `newtab` sets it). */
export function startLabel(start: unknown, options: ReadonlyArray<StartOption>): string {
  if (start === "home") return "New tab";
  return options.find((o) => o.value === start)?.label ?? "Where I left off";
}

/**
 * What to open once at start. `restore`, the host's `home` and an app that is gone open nothing extra; `newtab` with no
 * Browser opens nothing extra too.
 */
export function startTarget(start: unknown, hasApp: (id: string) => boolean): StartTarget {
  if (start === "library") return { kind: "library" };
  if (start === NEW_TAB_START) return hasApp(BROWSER_APP_ID) ? { kind: "newtab", appId: BROWSER_APP_ID } : null;
  if (typeof start === "string" && start.startsWith("app:") && hasApp(start.slice(4))) return { kind: "app", appId: start.slice(4) };
  return null;
}

type OrgTree = { active?: { account?: string; org?: string; workspace?: string } | null; accounts?: ReadonlyArray<{ id: string; orgs: ReadonlyArray<{ id: string; name: string }> }> } | null | undefined;

/**
 * The line beside a start page the organisation set (flow ACC-22, `start.html#flow=ACC-22`): "Fieldwork Studio ·
 * Dashboard", the organisation of the workspace in front and what it chose. With no organisation to name, just the choice.
 */
export function lockedStartLine(tree: OrgTree, label: string): string {
  const a = tree?.active;
  const acct = a?.account ? tree?.accounts?.find((x) => x.id === a.account) : undefined;
  const org = a?.org ? acct?.orgs.find((o) => o.id === a.org) ?? tree?.accounts?.flatMap((x) => x.orgs).find((o) => o.id === a.org) : undefined;
  const name = org?.name.trim();
  return name ? `${name} · ${label}` : label;
}
