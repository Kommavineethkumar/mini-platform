// The token one app frame holds, kept good for as long as the frame is open (CONTRACT § 5 `token`).
//
// A token lives a day on the wall clock, and the host counts by that clock. A timer set for "in 23 hours" does not: it stands still
// while the computer sleeps, so after a night or a weekend with the lid closed the token is over and the timer still has hours to
// go. So nothing here waits on a long timer. The time to renew is kept as a time of day and looked at again and again: on a slow
// tick, and at once when someone is back (`onLook`), when the shell is about to use the token itself (`usable`), and when the app
// says the host refused it (`refused`).
//
// The host alone decides whether there is a new one: `issue` names the installation the frame opened with, and the host says no for
// an app that is off, gone, replaced or updated, or whose workspace went away. A closed frame asks for nothing and is told nothing.
import { HostError } from "../api/client";
import { renewIn } from "../state/slotMsg";

export interface Issued { token: string; expiresAt?: number }
interface Deps {
  /** Ask the host for a new token for this very frame. */
  issue: () => Promise<Issued>;
  /** Give the app its new token. */
  deliver: (token: string) => void;
}

/** After "no" from the host the next look is this far off; an app that was turned off is not asked about over and over. */
export const REFUSED_WAIT_MS = 5 * 60_000;
/** The host did not answer (the network is still coming back after a sleep): soon. */
export const AWAY_WAIT_MS = 10_000;
/** An app that says "refused" more often than this gets the answer it had: a broken or greedy app cannot have tokens made in a loop. */
export const ASK_AGAIN_MS = 10_000;

export class FrameToken {
  private held: (Issued & { at: number }) | null = null;
  private renewAt = Number.POSITIVE_INFINITY;
  private saidNo = Number.NEGATIVE_INFINITY;
  private renewing: Promise<string> | null = null;
  private stopped = false;
  private offLook: (() => void) | null = null;

  constructor(private deps: Deps) {}

  /** The frame's first token. `bound`: it names its workspace. One that does not is never renewed here: the new one could be for another. */
  start(first: Issued, bound: boolean): void {
    if (this.stopped) return;
    this.hold(first);
    if (bound) this.offLook ??= onLook(() => this.look());
    else this.renewAt = Number.POSITIVE_INFINITY;
  }

  private hold(t: Issued): void {
    const now = Date.now();
    this.held = { ...t, at: now };
    this.renewAt = now + renewIn(t.expiresAt, now);
  }

  /** A new one, whatever the time: one request, however many ask meanwhile. */
  renew(): Promise<string> {
    if (this.stopped) return Promise.reject(new Error("This view is closed."));
    this.renewing ??= this.deps.issue().then((t) => {
      if (this.stopped) throw new Error("This view is closed.");
      this.hold(t);
      this.deps.deliver(t.token);
      return t.token;
    }).catch((e: unknown) => {
      const no = e instanceof HostError, now = Date.now();
      if (no) this.saidNo = now;
      this.renewAt = now + (no ? REFUSED_WAIT_MS : AWAY_WAIT_MS);
      throw e;
    }).finally(() => { this.renewing = null; });
    return this.renewing;
  }

  private look(): void {
    if (Date.now() >= this.renewAt) void this.renew().catch(() => {});
  }

  /** The token held, while it is good for a while yet; else null, and `usable` gets a new one. */
  good(): string | null {
    return this.held && !this.renewing && Date.now() < this.renewAt ? this.held.token : null;
  }

  /** The token to use now: a new one first when the one held is in its last hour or over. Without one, the one held, and the host says why. */
  async usable(): Promise<string> {
    const good = this.good();
    if (good) return good;
    try { return await this.renew(); }
    catch (e) { if (this.held && !this.stopped) return this.held.token; throw e; }
  }

  /** The app says the host refused its token. True once the app has been given one that may work. */
  async refused(): Promise<boolean> {
    if (this.stopped || !this.held || !this.offLook) return false;
    const now = Date.now(), lately = (at: number) => Math.abs(now - at) < ASK_AGAIN_MS;
    if (!this.renewing) {
      if (lately(this.saidNo)) return false;
      // It asked with the one from before: this one is on its way, or the app missed it.
      if (lately(this.held.at)) { this.deps.deliver(this.held.token); return true; }
    }
    return this.renew().then(() => true, () => false);
  }

  stop(): void {
    this.stopped = true;
    this.offLook?.();
    this.offLook = null;
  }
}

/** How often the open frames' tokens are looked at while nothing else happens: a comparison of two numbers each, no request. */
export const LOOK_EVERY_MS = 10_000;
const looks = new Set<() => void>();
const lookNow = () => { for (const fn of [...looks]) fn(); };
const shown = () => { if (document.visibilityState === "visible") lookNow(); };
let tick: ReturnType<typeof setInterval> | undefined;

/** Calls `fn` when someone may be back (the window shown or in front again, the network back) and every `LOOK_EVERY_MS`. */
function onLook(fn: () => void): () => void {
  if (!looks.size) {
    tick = setInterval(lookNow, LOOK_EVERY_MS);
    for (const e of ["focus", "online", "pageshow"]) window.addEventListener(e, lookNow);
    document.addEventListener("visibilitychange", shown);
  }
  looks.add(fn);
  return () => {
    looks.delete(fn);
    if (looks.size) return;
    clearInterval(tick);
    for (const e of ["focus", "online", "pageshow"]) window.removeEventListener(e, lookNow);
    document.removeEventListener("visibilitychange", shown);
  };
}
