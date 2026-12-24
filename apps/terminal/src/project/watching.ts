// Labs: Your project's commands. One command that runs again when a file of its project changes, in the session it ran in: one run
// at a time, and it ends as soon as the person types there, runs something else, closes the session or presses Stop. It is held in
// memory only, so nothing starts by itself after a restart. watch.ts holds the rules, watcher.ts watches. No SDK and no DOM.
import { changed, ends, PAUSE_MS, START, starts, type Turn, type WatchNow } from "./watch";
import type { Watcher } from "./watcher";

export interface WatchingDeps {
  now(): number;
  /** Start watching; `room` and the files are the caller's. */
  open(onChange: (paths: string[]) => void): Promise<Watcher>;
  /** Type the line and press Enter in its session: "typed" when something already waits at the prompt, "busy" when a program runs there. */
  run(line: string): "ran" | "typed" | "busy" | "gone";
  /** What the pane says about it changed. */
  changed(): void;
  /** It is over, and why when the person did not ask for it. */
  over(why: string | null): void;
  explain(e: unknown): string;
}

/** A run that has not started after this long never will: the shell did not take the line. */
const START_MS = 5000;
/** Mini tells about a changed file at most this long after it happened. */
export const SETTLE_MS = 600;
const OTHER = "Stopped watching: another command was run here";

export class Watching {
  private turn: Turn = START;
  private watcher: Watcher | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private late: ReturnType<typeof setTimeout> | undefined;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private done = false;
  private state: WatchNow;
  /** Its own run has begun in the shell. */
  private begun = false;

  /** `ok`: how the command went just before, null when that is not known. */
  constructor(readonly line: string, ok: boolean | null, private readonly d: WatchingDeps) {
    this.state = { phase: "looking", last: ok === null ? null : { ok, at: d.now() } };
    void d.open((paths) => this.files(paths)).then((w) => {
      if (this.done) { w.stop(); return; }
      this.watcher = w;
      this.set(this.turn.running ? "running" : "waiting");
      // Saved while the folders were being found.
      if (!this.turn.running && this.turn.pending.size) this.soon();
    }, (e: unknown) => this.stop(`Files could not be watched. ${d.explain(e)}`));
  }

  get now(): WatchNow { return this.state; }
  get folders(): Watcher["folders"] | null { return this.watcher?.folders ?? null; }
  private set(phase: WatchNow["phase"], last = this.state.last): void { this.state = { phase, last }; if (!this.done) this.d.changed(); }

  private files(paths: string[]): void {
    if (this.done) return;
    this.turn = changed(this.turn, paths);
    if (this.watcher && !this.turn.running) this.soon();
  }
  private soon(): void { clearTimeout(this.timer); this.timer = setTimeout(() => this.fire(), PAUSE_MS); }

  private fire(): void {
    if (this.done || this.turn.running) return;
    const how = this.d.run(this.line);
    if (how === "typed") { this.stop("Stopped watching: something else is typed at the prompt"); return; }
    if (how === "gone") return; // not connected just now: the change waits for the next one
    if (how === "busy") { this.stop("Stopped watching: another program runs in this terminal"); return; }
    this.turn = starts(this.turn);
    this.begun = false;
    this.set("running");
    this.late = setTimeout(() => { if (this.turn.running && !this.begun) { this.turn = START; this.set("waiting"); } }, START_MS);
  }

  /** A command began in the session; null while the shell has not said which. */
  started(command: string | null): void {
    if (this.done) return;
    if (command !== null && command.trim() !== this.line.trim()) { this.stop(OTHER); return; }
    clearTimeout(this.late);
    // The person pressed Run again, perhaps right after the last run.
    if (!this.turn.running || this.settle !== undefined) { clearTimeout(this.timer); this.unsettle(); this.turn = starts(this.turn); }
    this.begun = true;
    if (this.state.phase !== "running") this.set("running");
  }

  /** ... and ended. */
  ended(command: string | null, exit: number | null): void {
    if (this.done || !this.turn.running) return;
    if (command !== null && command.trim() !== this.line.trim()) { this.stop(OTHER); return; }
    clearTimeout(this.late);
    if (exit === null || exit === 130 || exit === 143) { this.stop("Stopped watching: the command was stopped"); return; }
    this.set("waiting", { ok: exit === 0, at: this.d.now() });
    // What the command wrote itself is reported a moment after it ended, and still belongs to this run.
    this.settle = setTimeout(() => {
      this.settle = undefined;
      const { turn, run, loop } = ends(this.turn);
      this.turn = turn;
      if (loop !== null) this.stop(`Stopped watching: the command changes ${loop.split("/").pop()} itself, so it would run for ever`);
      else if (run) this.soon();
    }, SETTLE_MS);
  }
  private unsettle(): void { clearTimeout(this.settle); this.settle = undefined; }

  /** Terminal is in sight again. */
  look(): void { void this.watcher?.look(); }

  stop(why: string | null = null): void {
    if (this.done) return;
    this.done = true;
    clearTimeout(this.timer); clearTimeout(this.late); this.unsettle();
    this.watcher?.stop();
    this.d.over(why);
  }
}
