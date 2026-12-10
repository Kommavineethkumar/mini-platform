// "Open System Monitor" from the shell's Add-on performance warning (Portal flow LIB-15, D32): Diagnostics opens on Numbers with
// the parts of Mini that belong to one app's add-ons marked. The shell hands over ids and names only, as view params
// `{ addOns: { host, hostName, apps: [{ id, name }] } }`; anything else is ignored. Nothing here asks the host for more.
import type { MetricsGroup } from "./types";

export interface AddOnFocus { host: string; hostName: string; apps: { id: string; name: string }[] }

const APP_ID = /^[a-z0-9.-]{3,100}$/;
const MAX_APPS = 32;
const name = (v: unknown, fallback: string) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : fallback);

/** The add-ons to show, from view params; null when the params carry none (or nothing well-formed). */
export function addOnFocusFrom(params: unknown): AddOnFocus | null {
  const raw = (params as { addOns?: unknown } | null | undefined)?.addOns as { host?: unknown; hostName?: unknown; apps?: unknown } | undefined;
  if (!raw || typeof raw !== "object" || typeof raw.host !== "string" || !APP_ID.test(raw.host) || !Array.isArray(raw.apps)) return null;
  const apps: AddOnFocus["apps"] = [];
  for (const a of raw.apps.slice(0, MAX_APPS)) {
    const id = (a as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || !APP_ID.test(id) || apps.some((x) => x.id === id)) continue;
    apps.push({ id, name: name((a as { name?: unknown }).name, id) });
  }
  return apps.length ? { host: raw.host, hostName: name(raw.hostName, raw.host), apps } : null;
}

/** The ids of the groups (parts of Mini) that belong to one of the add-ons, in the snapshot's order. */
export function focusGroups(groups: readonly MetricsGroup[], focus: AddOnFocus): string[] {
  const ids = new Set(focus.apps.map((a) => a.id));
  return groups.filter((g) => g.appId !== null && ids.has(g.appId)).map((g) => g.id);
}

const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The note above the numbers: which add-ons, and whether System Monitor has numbers of their own to mark. */
export function focusNote(focus: AddOnFocus, matched: number): { title: string; body: string } {
  const title = `Add-ons running in ${focus.hostName}: ${list(focus.apps.map((a) => a.name))}.`;
  const body = matched > 0
    ? `Their rows are marked in Processes below. Turn one off in ${focus.hostName}’s settings, under Add-ons.`
    : `Mini reports no separate numbers for them: what an add-on’s frame uses is counted with the window it is open in. Turn one off in ${focus.hostName}’s settings, under Add-ons.`;
  return { title, body };
}
