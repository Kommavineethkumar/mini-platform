// The tour that an app made in Builder has for someone new to it (docs/design/builder-tour.md). The app shows it and keeps who had it,
// in what it stores for this person. Mini only says two things: that it opened an app somebody else shared, and that the person asked.
import type { ShellApp } from "../api/client";
import { hasLocalHome } from "./builderHook";
import { appById, openView } from "./store";

type Toured = Pick<ShellApp, "id" | "tour" | "manifest">;

/** The one name for it, on every way to it. The app says it too, so that people find it again (apps/builder/src/core/app/tour.ts). */
export const TOUR_LABEL = "Show me around";
/** Only the Mini that has a made app's package knows whether there is a tour in it; an older one does not say. */
export const hasTour = (a: Pick<ShellApp, "tour"> | undefined): boolean => a?.tour === true;

const GIVEN_KEY = "mini.tour.given";
const given = (): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(GIVEN_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
};

/**
 * Whether the person may be new to this app: it has a tour and they did not make it here. The app decides with what it keeps for
 * them. One that keeps nothing can't, so Mini says it of that app once.
 */
export function maybeNewTo(a: Toured): boolean {
  if (!hasTour(a) || hasLocalHome(a.id)) return false;
  if (a.manifest.capabilities.some((c) => c.id === "storage.kv")) return true;
  const had = given();
  if (had.includes(a.id)) return false;
  try { localStorage.setItem(GIVEN_KEY, JSON.stringify([...had, a.id].slice(-200))); } catch { return false; }
  return true;
}

/** Open the app and have it show the person around. */
export function showAround(appId: string): void {
  if (hasTour(appById.peek().get(appId))) openView({ appId, params: { tour: Date.now() } });
}
