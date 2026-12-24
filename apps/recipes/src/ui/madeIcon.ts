import { mini } from "@mini/sdk";

/** Where Mini has the picture of an app the person made. Before Recipes is told where Mini is, there is none, and the kit draws a box. */
export function madeIcon(appId: string): string {
  try { return `${mini.hostUrl}/api/v1/apps/${encodeURIComponent(appId)}/icon`; } catch { return ""; }
}
