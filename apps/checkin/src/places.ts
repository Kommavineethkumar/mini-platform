// The ways into Check-ins from outside its own page: a row of the launcher or of a widget names a place, or one goal, in the view's
// params, and the app opens there. Pure, no imports: App.tsx listens, widget.ts and goalWidget.ts write them, the manifest's launcher
// rows have the same words.
export const PLACES = ["write", "calendar", "goals", "highlights", "page"] as const;
export type Place = (typeof PLACES)[number];
export interface Way { place: Place; goal?: string }

/** Where somebody pressed to go, or null for anything that is not exactly that. */
export function placeAsked(params: unknown): Way | null {
  const { place, goal } = (params ?? {}) as { place?: unknown; goal?: unknown };
  const to = PLACES.find(p => p === place);
  return to ? { place: to, ...(to === "goals" && typeof goal === "string" && /^[\w-]{1,64}$/.test(goal) ? { goal } : {}) } : null;
}
