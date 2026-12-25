// One "Change password", from its first step to its last, without the screen (ChangePassword.tsx draws it).
//
// A new password may be on a site before it is on the login here, so losing it locks a person out of their account. Two things
// keep it:
//   1. A copy in the vault, made BEFORE the password reaches the clipboard: a secure note, by the same `create` as any other
//      item. It outlives everything here: Vault hidden, its frame let go, Mini closed, the vault locked. Vault cannot read it
//      back (no app can); a person can, in Settings, Vault. It is deleted once the login itself has the password.
//   2. This object's memory, so a person who comes back to Vault finds the card where they left it. It is never drawn while
//      Vault is hidden, and it is dropped when the vault locks, when the card is closed, and AWAY_MS after Vault was hidden.
// Without the first (the person said no, or it failed) nothing is copied unless they ask for that, told what it risks.
import { refusalMessage } from "./approval";
import { keptName } from "./changeCore";
import type { Item } from "./core";

/** How long a change waits in memory while Vault is hidden. */
export const AWAY_MS = 30 * 60_000;
/** Mini tells no app when the vault locks, so it is asked for as long as a new password is in memory. */
export const LOCK_CHECK_MS = 5_000;

export type Step = "open" | "copy" | "save" | "done";
export interface Kept { id: string; name: string }
/** What the app around it does. Every call may be refused or left unanswered (approval.ts). */
export interface ChangeHost {
  /** The items on screen. */
  items: () => Item[];
  /** Reads the vault again: its items, or null when it is locked. */
  read: () => Promise<Item[] | null>;
  /** Makes a secure note. */
  keep: (name: string, text: string) => Promise<Kept>;
  remove: (id: string) => Promise<void>;
  copy: (text: string) => Promise<boolean>;
  /** Stores the password on the login. Answers a sentence when it did not. */
  save: (login: Item, password: string) => Promise<string | null>;
  isLocked: () => Promise<boolean>;
  /** Whether a person can see Vault now. */
  shown: () => boolean;
  /** Says a line to screen readers. */
  said: (text: string) => void;
  /** It went away on its own. `lost`: there was a new password and no copy of it. */
  ended: (change: Change, why: "locked" | "away", lost: boolean) => void;
  /** A save ended after the card was gone. */
  savedLate: (change: Change) => void;
}

export class Change {
  step: Step;
  /** The last one copied, or kept to be copied. */
  password = "";
  /** It was put on the clipboard, so the site may have it. */
  copied = false;
  /** Its copy in the vault. */
  kept: Kept | null = null;
  busy: "keep" | "save" | "remove" | "check" | null = null;
  problem = "";
  /** Keeping a copy failed: copying without one is on offer. */
  bare = false;
  /** The question before the card closes. */
  asking = false;
  /** Vault could not look whether its copy is still there. */
  unchecked = false;
  /** Vault was hidden since, and the card came back. */
  returned = false;
  over = false;
  private listeners = new Set<() => void>();
  private since = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(readonly login: Item, opened: boolean, private host: ChangeHost, /** It can only be saved in Settings, so Vault cannot know whether it was. */ readonly elsewhere = false) { this.step = opened ? "copy" : "open"; }

  listen(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  set(patch: Partial<Pick<Change, "step" | "problem" | "asking" | "bare">>): void { Object.assign(this, patch); this.changed(); }
  private changed() { for (const fn of [...this.listeners]) fn(); }

  /** Step 2: keeps a copy in the vault, then puts the password on the clipboard. `bare`: the person chose to go on without the copy. */
  async take(password: string, bare = false): Promise<void> {
    if (this.busy || this.over || !password) return;
    this.problem = "";
    let kept: Kept | null = null;
    if (!bare) {
      kept = await this.keepCopy(password, "Vault could not keep a copy, so the new password was not copied.");
      if (!kept || this.over) return;
    }
    // One copied before stays in the vault under its own name: the site may have that one.
    Object.assign(this, { password, kept, copied: false, bare: false, unchecked: false, step: "save" });
    this.changed();
    // Hidden meanwhile (the answer was given on another page of Mini): copied on the next press, where it can be pasted.
    if (this.host.shown()) await this.copyAgain(bare);
  }

  /** The password in hand has no copy in the vault: makes one now. */
  async keepNow(): Promise<void> {
    if (this.busy || this.over || !this.password) return;
    this.problem = "";
    const kept = await this.keepCopy(this.password, "Vault could not keep a copy.");
    if (kept && !this.over) { this.kept = kept; this.asking = false; this.host.said("Vault keeps a copy of the new password."); this.changed(); }
  }

  private async keepCopy(password: string, failed: string): Promise<Kept | null> {
    this.busy = "keep"; this.changed();
    try {
      const kept = await this.host.keep(keptName(this.login, this.host.items()), password);
      if (typeof kept?.id !== "string" || !kept.id) throw new Error("no id");
      return kept;
    } catch (error) {
      this.problem = `${failed} ${refusalMessage(error, "Check that the vault is unlocked and try again.")}`;
      this.bare = this.step === "copy";
      return null;
    } finally { this.busy = null; this.changed(); }
  }

  /** `pressed`: on a press of its own. After the vault answered, the browser may no longer count the first press and refuse. */
  async copyAgain(pressed = true): Promise<void> {
    const password = this.password;
    if (!password) return;
    const ok = await this.host.copy(password);
    if (this.password !== password) return;
    this.copied ||= ok;
    if (ok) this.problem = "";
    else if (pressed) this.problem = "Could not copy to the clipboard. Show the new password and type it on the site.";
    this.host.said(ok ? "New password copied." : pressed ? "" : "A copy is in Vault. Press Copy new password to put it on the clipboard.");
    this.changed();
  }

  /** Step 3: the login gets the password, and the copy in the vault goes. */
  async store(): Promise<void> {
    if (this.busy || this.over || !this.password) return;
    Object.assign(this, { busy: "save", problem: "", asking: false }); this.changed();
    let problem: string | null = "Could not save the new password.";
    try { problem = await this.host.save(this.login, this.password); } finally { this.busy = null; this.changed(); }
    if (problem !== null) { this.problem = problem; this.changed(); return; }
    if (this.over) this.host.savedLate(this);
    await this.finish();
  }

  /** The login is saved in Settings, where Vault cannot see it: the copy goes only when the login was changed since. */
  async storedElsewhere(): Promise<void> {
    if (this.busy || this.over) return;
    this.busy = "check"; this.problem = ""; this.changed();
    let now: Item | undefined;
    try { now = (await this.host.read())?.find(item => item.id === this.login.id); } catch { /* said below */ } finally { this.busy = null; this.changed(); }
    if (this.over) return;
    if (now?.updatedAt === undefined || now.updatedAt <= (this.login.updatedAt ?? Number.POSITIVE_INFINITY)) {
      this.set({ problem: `Vault sees no change to ${this.login.name} yet. Save the new password on it in Settings › Privacy and security › Vault first.` });
      return;
    }
    await this.finish();
  }

  private async finish(): Promise<void> {
    this.password = ""; this.step = "done"; this.asking = false; this.changed();
    if (this.kept) await this.removeKept();
  }

  /** Deletes the copy. It stays named in `kept` when that failed, so the card can say so. */
  async removeKept(): Promise<boolean> {
    if (!this.kept || this.busy) return !this.kept;
    this.busy = "remove"; this.problem = ""; this.changed();
    try { await this.host.remove(this.kept.id); this.kept = null; } catch (error) {
      this.problem = refusalMessage(error, "Vault could not delete it.");
    } finally { this.busy = null; this.changed(); }
    return !this.kept;
  }

  /** Anything that would close the card: true when it stays and asks first. */
  hold(): boolean {
    if (this.busy) return true;
    if (!this.password) return false;
    this.set({ asking: true });
    return true;
  }

  /** Closes and leaves the copy in the vault, once it is seen to be there. True: the card may go. */
  async leaveCopy(): Promise<boolean> {
    if (this.busy) return false;
    if (this.kept && !this.unchecked) {
      const { id } = this.kept;
      this.busy = "check"; this.problem = ""; this.changed();
      let items: Item[] | null = null;
      try { items = await this.host.read(); } catch { /* unchecked, below */ } finally { this.busy = null; this.changed(); }
      if (this.over) return false;
      if (!items) { this.unchecked = true; this.changed(); return false; }
      if (!items.some(item => item.id === id)) { this.kept = null; this.set({ problem: "The copy is no longer in Vault. Someone deleted it." }); return false; }
    }
    this.end();
    return true;
  }

  /** Closes for good: the password was not used, or is lost with the person's word for it. True: the card may go. */
  async drop(): Promise<boolean> {
    if (this.busy) return false;
    if (this.kept && !(await this.removeKept())) { this.set({ problem: `The copy is still in Vault. ${this.problem}` }); return false; }
    this.end();
    return true;
  }

  /** Vault is hidden. True when there is something to come back to; it then waits here, and nothing of it is drawn. */
  away(): boolean {
    if (this.over || (this.step === "done" && !this.busy)) { this.end(); return false; }
    this.since = Date.now();
    this.stop();
    this.timer = setInterval(() => void this.check(), LOCK_CHECK_MS);
    return true;
  }
  /** Vault shows again, with the items it just read. False when there is nothing to go on with. */
  back(items: Item[]): boolean {
    if (this.expired()) this.lapse("away");
    this.stop();
    if (this.over) return false;
    this.returned = true;
    if (this.kept && !items.some(item => item.id === this.kept?.id) && this.step !== "done") this.kept = null;
    return true;
  }
  private expired = () => !!this.since && !this.busy && Date.now() - this.since > AWAY_MS;
  private stop() { clearInterval(this.timer); this.timer = undefined; }
  /** Asked every LOCK_CHECK_MS while the password is in memory, hidden or not. */
  async check(): Promise<void> {
    if (this.over || this.busy) return;
    if (this.timer && this.expired()) { this.lapse("away"); return; }
    if (!this.password) return;
    const locked = await this.host.isLocked().catch(() => false);
    if (locked && !this.over) this.lapse("locked");
  }
  /** The vault is locked, or nobody came back: the password leaves memory. Its copy, if it has one, is where it was. */
  lapse(why: "locked" | "away"): void {
    if (this.over) return;
    const lost = !!this.password && !this.kept;
    const had = !!this.password;
    this.end();
    if (had) this.host.ended(this, why, lost);
  }
  end(): void { this.stop(); this.over = true; this.password = ""; this.changed(); }
}
