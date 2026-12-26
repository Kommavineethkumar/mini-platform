// The Dashboard's own Labs switches: booleans in this app's manifest `settings`, off by default, followed live through
// `store.mine`. ("Dashboard that writes itself" and "Copy as call" are core switches the shell tells this app about.)
export type DashLab = "labsWrapup" | "labsLookcloser" | "labsCalmboard" | "labsDayparts" | "labsWeekahead" | "labsWeekreview";

/** Whether a lab is on in the person's settings. Anything but a plain `true` reads as off. */
export const labOn = (settings: unknown, key: DashLab): boolean =>
  typeof settings === "object" && settings !== null && (settings as Record<string, unknown>)[key] === true;
