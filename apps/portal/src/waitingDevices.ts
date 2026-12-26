// Devices that wait for an answer, by the person who signed in on them. Pure: the page (sections/Devices.tsx) draws and asks.
import { oldestFirst } from "./approvalsQueue";
import type { Device } from "./types";
import { bare } from "./util";

export interface WaitingGroup { userId: string; devices: Device[] }

/** The one who waits longest comes first, and so does the oldest device of each. */
export function waitingGroups(devices: readonly Device[]): WaitingGroup[] {
  const groups = new Map<string, Device[]>();
  for (const d of oldestFirst(devices.filter((x) => x.status === "pending"), (x) => x.createdAt)) {
    const mine = groups.get(bare(d.userId));
    if (mine) mine.push(d); else groups.set(bare(d.userId), [d]);
  }
  return [...groups].map(([userId, list]) => ({ userId, devices: list }));
}

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
/** Whether the same person already uses an approved device of this name: a new sign-in on it, or another device that says it is. */
export const sameNameInUse = (d: Device, all: readonly Device[]): boolean =>
  !!plain(d.name) && all.some((x) => x.id !== d.id && x.status === "approved" && bare(x.userId) === bare(d.userId) && plain(x.name) === plain(d.name));

/** What Approve all did, in one line. */
export function approvedAllWords(done: number, of: number): string {
  if (done === of) return `${of} devices approved`;
  return done === 0 ? "No device was approved. Try again." : `${done} of ${of} devices approved. Try again for the rest.`;
}
