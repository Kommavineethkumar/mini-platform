// Labs: Run again when you save. The person presses once for one command, in one session and one folder; from then on this runs that
// very command there after each save, until it is stopped. It decides when, and when to give up; what may run at all is
// repeatRules.ts, and the run itself goes the way of "Run the last command again" (lastActions.ts), which refuses anything but an
// idle shell at an empty prompt. No DOM, no SDK. In memory only, so a restart of Mini ends it.

/** Quiet time after a save: several files are often saved together. */
export const QUIET_MS = 400;
/** After a run only saves in the Editor count for this long: the rest may be what the command itself wrote. */
export const SETTLE_MS = 2000;
export const MAX_AGE_MS = 8 * 60 * 60 * 1000;
/** It never runs more often than this in a minute: saves in the Editor then wait their turn, and changes on disk are taken for a loop. */
export const MAX_A_MINUTE = 10;
/** A shell that has not begun the command by then is not where it was. */
const BEGIN_MS = 5000;
/** The prompt is drawn a moment after a command ends. */
const PROMPT_LOOK_MS = 200, PROMPT_LOOKS = 20;

/** How the latest repeat ended. */
export interface Outcome { words: string; kind: "ok" | "danger" | "neutral" }

export interface Repeat {
  readonly id: string;
  readonly command: string;
  readonly cwd: string;
  readonly since: number;
  running: boolean;
  /** Of the latest repeat; null until one ended, or while it is being read. */
  outcome: Outcome | null;
  /** How many times it ran by itself. */
  times: number;
}

interface Kept extends Repeat {
  /** Typed into the shell, which has not said yet that it began. */
  launched: boolean;
  /** Saved while it ran: once more after. */
  again: boolean;
  endedAt: number;
  recent: number[];
  /** A save in the Editor is among what it waits for. */
  byHand: boolean;
  looks: number;
  timer?: ReturnType<typeof setTimeout>;
  limit?: ReturnType<typeof setTimeout>;
}

export interface RepeatDeps {
  /** The shell waits at its prompt, as far as it says. */
  ready(id: string): boolean;
  /** Run it there now. Null when it was typed, else why not, in plain words. */
  run(id: string, command: string, cwd: string): string | null;
  /** What the command that just ended there came to. */
  outcome(id: string, exit: number | null): Promise<Outcome>;
  changed(): void;
  /** It stopped by itself. */
  say(text: string): void;
  now?(): number;
}

const short = (command: string) => (command.length > 48 ? `${command.slice(0, 47)}…` : command);

export class Repeats {
  private readonly all = new Map<string, Kept>();
  private readonly now: () => number;
  constructor(private readonly d: RepeatDeps) { this.now = d.now ?? Date.now; }

  get(id: string | null | undefined): Repeat | undefined { return id ? this.all.get(id) : undefined; }
  get size(): number { return this.all.size; }
  ids(): string[] { return [...this.all.keys()]; }

  /** The person's press. */
  start(id: string, command: string, cwd: string): void {
    this.drop(id);
    const r: Kept = { id, command, cwd, since: this.now(), running: false, outcome: null, times: 0, launched: false, again: false, endedAt: 0, recent: [], byHand: false, looks: 0 };
    r.limit = setTimeout(() => this.stop(id, "after 8 hours"), MAX_AGE_MS);
    this.all.set(id, r);
    this.d.changed();
  }

  /** `why`: said to the person ("because …"); left out when they pressed Stop or can see it for themselves. */
  stop(id: string, why?: string): void {
    const r = this.all.get(id);
    if (!r) return;
    this.drop(id);
    if (why) this.d.say(`${short(r.command)} no longer runs when you save, ${why}`);
    this.d.changed();
  }
  stopAll(why?: string): void { for (const id of this.ids()) this.stop(id, why); }

  private drop(id: string): void {
    const r = this.all.get(id);
    if (!r) return;
    clearTimeout(r.timer);
    clearTimeout(r.limit);
    this.all.delete(id);
  }

  /** A file was saved in the Editor: every repeat hears of it. */
  saved(): void { for (const r of this.all.values()) { r.byHand = true; this.wake(r); } }

  /** Files changed on disk near the command of this session. */
  touched(id: string): void {
    const r = this.all.get(id);
    // While it runs, and for a moment after, these may be its own files.
    if (r && !r.running && !r.launched && this.now() - r.endedAt >= SETTLE_MS) this.wake(r);
  }

  private wake(r: Kept): void {
    if (r.running || r.launched) { r.again = true; return; }
    r.looks = 0;
    this.later(r, QUIET_MS);
  }
  private later(r: Kept, ms: number): void {
    clearTimeout(r.timer);
    r.timer = setTimeout(() => this.fire(r), ms);
  }

  private fire(r: Kept): void {
    if (this.all.get(r.id) !== r || r.running || r.launched) return;
    const now = this.now();
    if (now - r.since >= MAX_AGE_MS) { this.stop(r.id, "after 8 hours"); return; }
    if (!this.d.ready(r.id) && ++r.looks <= PROMPT_LOOKS) { this.later(r, PROMPT_LOOK_MS); return; }
    r.recent = r.recent.filter((t) => now - t < 60_000);
    const oldest = r.recent.length >= MAX_A_MINUTE ? r.recent[0] : undefined;
    if (oldest !== undefined && r.byHand) { this.later(r, oldest + 60_000 - now); return; }
    if (oldest !== undefined) { this.stop(r.id, `because it ran ${MAX_A_MINUTE} times in a minute. Something may be changing files by itself`); return; }
    r.byHand = false;
    r.launched = true;
    const why = this.d.run(r.id, r.command, r.cwd);
    if (why !== null) { this.stop(r.id, `because it could not run: ${why.charAt(0).toLowerCase()}${why.slice(1)}`); return; }
    r.recent.push(now);
    r.times++;
    r.timer = setTimeout(() => { if (r.launched) this.stop(r.id, "because the terminal did not start it"); }, BEGIN_MS);
  }

  /** A command began in this session: this one's own, or something else. */
  began(id: string): void {
    const r = this.all.get(id);
    if (!r) return;
    if (!r.launched) { this.stop(id, "because something else ran in its terminal"); return; }
    clearTimeout(r.timer);
    r.launched = false;
    r.running = true;
    r.outcome = null;
    this.d.changed();
  }

  ended(id: string, exit: number | null): void {
    const r = this.all.get(id);
    if (!r?.running) return;
    r.running = false;
    r.endedAt = this.now();
    const { times } = r;
    void this.d.outcome(id, exit).then((o) => {
      if (this.all.get(id) !== r || r.times !== times || r.running) return;
      r.outcome = o;
      this.d.changed();
    }, () => { /* the reader did not load: the bar still says how it ended */ });
    if (r.again) { r.again = false; r.looks = 0; this.later(r, QUIET_MS); }
    this.d.changed();
  }

  typed(id: string): void { this.stop(id, "because you typed in its terminal"); }
  moved(id: string, cwd: string): void { const r = this.all.get(id); if (r && cwd !== r.cwd) this.stop(id, "because its terminal is in another folder now"); }

  close(): void { for (const id of this.ids()) this.drop(id); }
}
