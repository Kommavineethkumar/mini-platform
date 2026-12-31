// One clock for a session. A writing round, breakout tables, a game, a warm-up and a plan's step start and end at a time that one
// person's computer wrote, and a card belongs to a round or a table by when it was written. Computers do not agree on the time: with
// a clock three minutes ahead, a round of three minutes was over as it began, and everyone's cards lay open to that person.
//
// The portal says when it took each change, by its own clock, so what is written and read here goes by that one. How far off this
// computer is, is only ever taken from what proves it:
// - a change that is here was taken before now, so a clock that is behind that time is behind by at least as much;
// - a change of this person's own was taken after they made it, so a clock ahead of that is ahead by at least as much.
// With no proof, and in a personal workspace, it is this computer's time.
import { useEffect, useMemo, useState } from "preact/hooks";

/** An entry as the clock hears it: when the portal took it, or here still `pending` on its way there. */
interface Heard { id: string; at?: number; seq?: number; by?: string; pending?: boolean }

/** The computer's clock and the time since the page opened go apart by more than this only when the clock was set, or it slept. */
const SET_MS = 1000;

export class RoomClock {
  /** The portal's clock is at least this far ahead of this computer's, and at most this. */
  private least = -Infinity;
  private most = Infinity;
  private steady: number | null = null;
  /** This person's own changes on their way: when each was first seen here, and the room's newest change then. */
  private sent = new Map<string, { at: number; after: number }>();
  private wall: () => number;
  private run: () => number;
  constructor(wall: () => number = () => Date.now(), run: () => number = () => performance.now()) { this.wall = wall; this.run = run; }

  private reset(): void { this.least = -Infinity; this.most = Infinity; this.sent.clear(); }
  /** What was proven holds until this computer's clock is set, or it slept. */
  private check(): void {
    const steady = this.wall() - this.run();
    if (this.steady !== null && Math.abs(steady - this.steady) > SET_MS) this.reset();
    if (this.steady === null || Math.abs(steady - this.steady) > SET_MS) this.steady = steady;
  }
  /** Reads what the entries of a team's room prove. */
  hear(entries: readonly Heard[], me: string): void {
    this.check();
    const now = this.wall(), after = entries.reduce((n, e) => (e.pending ? n : Math.max(n, e.seq ?? 0)), 0);
    let newest = -Infinity;
    for (const { id, at, seq = 0, by, pending } of entries) {
      if (typeof at !== "number") continue;
      const sent = this.sent.get(id);
      if (pending) { if (!sent) this.sent.set(id, { at: now, after }); continue; }
      if (at > newest) newest = at;
      if (!sent) continue;
      this.sent.delete(id);
      // One that was refused shows what was there before, or somebody else's: neither was taken after this was sent.
      if (by === me && seq > sent.after && at - sent.at < this.most) this.most = at - sent.at;
    }
    if (newest - now > this.least) this.least = newest - now;
    // Both cannot be so: the newer proof is the one that is here.
    if (this.least > this.most) this.most = Infinity;
  }
  now(): number {
    this.check();
    return this.wall() + (this.least > 0 ? this.least : this.most < 0 ? this.most : 0);
  }
  leave(): void { this.steady = null; this.reset(); }
}

const clock = new RoomClock();
/** The time as the open session's portal has it, as far as that is known. */
export const roomNow = (): number => Math.round(clock.now());
/** Keeps the session's time from its room. Before anything that reads it. `saved`: changes as this person's own writes are taken, of
 *  which the room tells nobody when the words stay as they were: it is asked then. */
export function useRoomClock(room: { readonly scope: { readonly kind: string }; entries(): readonly Heard[] } | null, me: string, entries: readonly Heard[], saved: string | null): void {
  const team = room !== null && room.scope.kind !== "personal";
  useMemo(() => clock.leave(), [room]);
  useMemo(() => { if (team) clock.hear(entries, me); }, [room, entries]);
  useMemo(() => { if (team) clock.hear(room.entries(), me); }, [room, saved]);
}

/** The longest a stage's timer sleeps before it looks at the room's clock again: that clock can be put right while it sleeps. */
const LOOK_MS = 15_000;
/** Draws the caller again once the room's clock reaches `next`, and not before: a start or an end is then met on every screen, also on
 *  one that learned how far off its clock is after it began to wait. */
export function useRoomTime(next: number | null): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (next === null) return;
    let t: ReturnType<typeof setTimeout>;
    const wait = () => { t = setTimeout(() => (roomNow() < next ? wait() : tick((n) => n + 1)), Math.min(LOOK_MS, Math.max(0, next - roomNow()) + 20)); };
    wait();
    return () => clearTimeout(t);
  }, [next]);
}
