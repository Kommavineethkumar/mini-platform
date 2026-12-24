// When somebody was last seen, for an admin who looks at one person: the newest of what their devices and the activity log
// say. Pure, so a read that failed is said and never taken for "not yet".
import type { Device } from "./types";
import { bare } from "./util";

/** A person's own devices that count, newest first: one that waits stands before the others, and a revoked one is gone. */
export function devicesOf(devices: readonly Device[], userId: string): Device[] {
  const waits = (d: Device) => (d.status === "pending" ? 0 : 1);
  return devices.filter((d) => bare(d.userId) === bare(userId) && d.status !== "revoked")
    .sort((a, b) => waits(a) - waits(b) || (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0) || a.name.localeCompare(b.name));
}

/** The newest moment known, `null` when both were read and hold none, `undefined` when a read is missing and the other holds none. */
export function lastActive(devices: readonly Device[] | undefined, userId: string, logged: number | null | undefined): number | null | undefined {
  const seen = devices?.filter((d) => bare(d.userId) === bare(userId)).map((d) => d.lastSeenAt ?? 0) ?? [];
  const newest = Math.max(0, ...seen, logged ?? 0);
  if (newest > 0) return newest;
  return devices && logged !== undefined ? null : undefined;
}
