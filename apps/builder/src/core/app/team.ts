// Records a workspace shares (docs/design/builder-team-data.md): which apps can, and under which key. The work itself is
// Mini's own script in the app's page (`@mini/sdk/team-records.iife`, put there by package.ts); the app's code is the same
// either way.
// Pure: no DOM, no Preact.
import type { AppSurfaces } from "./surfaces";

const KEY_RE = /^[a-z0-9]{2,16}$/;
export const isTeamKey = (v: unknown): v is string => typeof v === "string" && KEY_RE.test(v);

/** Random, so two apps that end up with the same id still never read each other's shared records. */
export function newTeamKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

/** The key an app's package carries, or undefined for one that keeps no records or was made before there was a key. */
export const teamKeyFor = (d: { teamKey?: string }, surfaces: Pick<AppSurfaces, "tables">): string | undefined => (surfaces.tables?.length && isTeamKey(d.teamKey) ? d.teamKey : undefined);
