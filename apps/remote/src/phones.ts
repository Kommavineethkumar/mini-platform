// Which phones are paired now, and until when. A phone's access ends a fixed time after it paired ("Stays paired for", 4 hours
// unless the person changed it). A host from before 24 December 2026 lists it until something asks for it, so whatever says a phone is there
// (this app, and the shell before it offers "Send to my phone") reads the list through `livePhones`.
interface PairedPhone { pairedAt?: number }
/** The parts of the host's pairing status (protocol.ts `PairingStatus`) read here. */
export interface PairedPhones { devices?: readonly PairedPhone[]; deviceTtlMinutes?: number }

/** When a phone's access ends, or null when the host does not say (an older one). */
export function phoneEnds(d: PairedPhone, p: Pick<PairedPhones, "deviceTtlMinutes">): number | null {
  return typeof d.pairedAt === "number" && typeof p.deviceTtlMinutes === "number" && p.deviceTtlMinutes > 0 ? d.pairedAt + p.deviceTtlMinutes * 60_000 : null;
}

/** The same status without the phones whose access has ended; the same object when none has. */
export function livePhones<T extends PairedPhones | null>(p: T, now: number): T {
  if (!p?.devices?.length) return p;
  const live = p.devices.filter((d) => { const end = phoneEnds(d, p); return end === null || end > now; });
  return live.length === p.devices.length ? p : { ...p, devices: live };
}

/** Whether a phone is paired now that is given what the shell publishes (one for approvals only or for some apps never is). */
export const phoneReads = (p: PairedPhones & { scope?: string }, now: number): boolean =>
  !!livePhones(p, now).devices?.length && (p.scope === undefined || p.scope === "full" || p.scope === "read_only");

/** When the next, or with `last` the last, of the phones paired now loses its access. Null when nothing says so. */
export function phonesEnd(p: PairedPhones | null, last = false): number | null {
  if (!p) return null;
  const ends = (p.devices ?? []).map((d) => phoneEnds(d, p)).filter((t): t is number => t !== null);
  return ends.length ? (last ? Math.max(...ends) : Math.min(...ends)) : null;
}

/** "15:57", or "tomorrow at 09:10": access lasts a day at most. */
export function untilWords(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return new Date(at).toDateString() === new Date(now).toDateString() ? time : `tomorrow at ${time}`;
}
