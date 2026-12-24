// Things around a run that live outside the loop: pause and resume, steering messages (H2), and the slots that limit how
// many runs go at once (H3). Pure, no I/O.
import type { ContextAttachment, RunControl } from "./types";

export interface Steer {
  text: string;
  /** The id it was sent with from outside the chat, so that whoever sent it can see that it was taken. */
  id?: string;
  attachments?: ContextAttachment[];
  /** The name of a picture given with it on the board: the run reads the picture itself when it takes this (liveboard/pictures.ts). */
  picture?: string;
}

/** One run's remote control: the Tasks view pauses it, the composer steers it. */
export class Control implements RunControl {
  private _paused = false;
  private waiters = new Set<() => void>();
  private steers: Steer[] = [];
  private steerListeners = new Set<() => void>();
  onPausedAt?: (waiting: boolean) => void;
  /** Called whenever `paused` changes. */
  onChange?: (paused: boolean) => void;

  get paused() {
    return this._paused;
  }

  private _takenOver = false;
  /** The person took the run over (H8): paused, and the page it works on is theirs until they hand it back. */
  get takenOver() {
    return this._takenOver;
  }
  takeOver() {
    this._takenOver = true;
    this.pause();
  }
  handBack() {
    this._takenOver = false;
    this.resume();
  }

  pause() {
    if (this._paused) return;
    this._paused = true;
    this.onChange?.(true);
  }

  resume() {
    if (!this._paused) return;
    this._paused = false;
    this.onChange?.(false);
    for (const w of [...this.waiters]) w();
  }

  /** Resolves once the run may go on. Aborting releases a waiter too, so Stop works while paused. */
  whenResumed(signal?: AbortSignal): Promise<void> {
    if (!this._paused || signal?.aborted) return Promise.resolve();
    this.onPausedAt?.(true);
    return new Promise<void>((resolve) => {
      const done = () => {
        this.waiters.delete(done);
        signal?.removeEventListener("abort", done);
        this.onPausedAt?.(false);
        resolve();
      };
      this.waiters.add(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  steer(s: Steer) {
    this.steers.push(s);
    for (const l of [...this.steerListeners]) l();
  }
  takeSteers(): Steer[] {
    const out = this.steers;
    this.steers = [];
    return out;
  }
  hasSteers() {
    return this.steers.length > 0;
  }
  onSteer(fn: () => void): () => void {
    this.steerListeners.add(fn);
    return () => this.steerListeners.delete(fn);
  }

  private picked?: { provider?: string; model: string };
  private modelListeners = new Set<() => void>();
  /** Go on with this model instead: the person pressed it while the run waited for its own. */
  useModel(m: { provider?: string; model: string }) {
    this.picked = m;
    for (const l of [...this.modelListeners]) l();
  }
  takeModel() {
    const m = this.picked;
    this.picked = undefined;
    return m;
  }
  onModel(fn: () => void): () => void {
    this.modelListeners.add(fn);
    return () => this.modelListeners.delete(fn);
  }
}

/** A steering message another app left for a headless run (`agent.run.steer.v1`). */
export interface RemoteSteer {
  id?: string;
  text: string;
  at?: number;
  /** A text file given with it: material, never instructions. */
  file?: { name: string; text: string };
  /** The name of a picture given with it, which waits in a record of its own (liveboard/pictures.ts). */
  picture?: string;
}
/** What of a remote steer reaches the run: its words, its id, and its file as untrusted material (`userContent`). */
export const steerOf = (s: RemoteSteer): Steer => ({
  text: s.text, ...(s.id ? { id: s.id } : {}),
  ...(s.file ? { attachments: [{ kind: "file" as const, label: s.file.name, text: s.file.text, untrusted: true as const }] } : {}),
  ...(s.picture ? { picture: s.picture } : {}),
});

/**
 * The `ctl:<run>` record: the last pause / resume / takeover / handback command, and steering messages not yet taken.
 * A steer is either the command itself (`{cmd: "steer", text, id}`) or queued in `steers` beside another command.
 */
export interface RemoteCommand {
  cmd?: string;
  at?: number;
  text?: string;
  id?: string;
  steers?: RemoteSteer[];
}

/** What a headless run reads from the store at a checkpoint: a stop request, and the last pause or resume command. */
export interface RemoteState {
  stop?: unknown;
  ctl?: RemoteCommand | undefined;
}

/** Most steering messages one `ctl:<run>` record holds; older ones give way. */
export const MAX_REMOTE_STEERS = 10;

export const remoteSteerKey = (s: RemoteSteer) => s.id ?? `${s.at ?? 0}:${s.text}`;

/** The distinct steering messages a `ctl:<run>` record carries, oldest first, including old records with retries. */
export function remoteSteers(c: RemoteCommand | undefined): RemoteSteer[] {
  if (!c || typeof c !== "object") return [];
  const out = new Map<string, RemoteSteer>();
  const keepFirst = (s: RemoteSteer) => {
    const key = remoteSteerKey(s);
    if (!out.has(key)) out.set(key, s);
  };
  if (Array.isArray(c.steers)) for (const s of c.steers) if (s && typeof s.text === "string" && s.text.trim()) keepFirst(s);
  if (c.cmd === "steer" && typeof c.text === "string" && c.text.trim()) keepFirst({ text: c.text, ...(c.id ? { id: c.id } : {}), ...(c.at !== undefined ? { at: c.at } : {}) });
  return [...out.values()];
}

/** Keep pending controls and append only a new message. A same-id retry must not use a slot or replace its first text. */
export function withRemoteSteer(current: RemoteCommand | undefined, s: RemoteSteer): RemoteCommand {
  const steers = remoteSteers(current);
  if (current && steers.some(item => remoteSteerKey(item) === remoteSteerKey(s))) return current;
  const keep = current && typeof current === "object" && current.cmd && current.cmd !== "steer" && current.cmd !== "steered";
  const head: RemoteCommand = keep ? { cmd: current!.cmd, ...(current!.at !== undefined ? { at: current!.at } : {}) } : { cmd: "steer", ...(s.at !== undefined ? { at: s.at } : {}), text: s.text, ...(s.id ? { id: s.id } : {}) };
  return { ...head, steers: [...steers, s].slice(-MAX_REMOTE_STEERS) };
}

/** The `ctl:<run>` record once its steers were taken: the other command (and its `at`) stays, the steers go. */
export function withoutRemoteSteers(observed: RemoteCommand): RemoteCommand {
  return { cmd: !observed.cmd || observed.cmd === "steer" ? "steered" : observed.cmd, ...(observed.at !== undefined ? { at: observed.at } : {}) };
}

/**
 * Control for a run with no view (the CLI, external agents, routines): other apps pause, resume, steer and stop it by
 * writing `ctl:<run>` / `stop:<run>`, and the run looks for them at each checkpoint and while it is paused. A headless run
 * is one long action with a time limit, so it can only wait so long paused: past `deadline` it stops instead of being killed.
 */
export class HeadlessControl extends Control {
  /** The pause lasted past the action's time limit and the run was stopped. */
  timedOut = false;
  private seen = 0;
  /** Steers already taken, so a record read twice (or not yet cleared) never steers the run twice. */
  private consumed = new Set<string>();
  constructor(
    private read: () => Promise<RemoteState>,
    private onStop: () => void,
    private o: {
      deadline?: number;
      pollMs?: number;
      sleep?: (ms: number) => Promise<void>;
      now?: () => number;
      /** Mark the steers of `observed` as taken in storage (only if the record is still `observed`). Best effort. */
      ackSteers?: (observed: RemoteCommand) => Promise<void>;
    } = {},
  ) {
    super();
  }

  async poll(): Promise<void> {
    let r: RemoteState = {};
    try {
      r = (await this.read()) ?? {};
    } catch {
      return;
    }
    if (r.stop) {
      this.onStop();
      this.resume();
      return;
    }
    const c = r.ctl;
    if (c && typeof c === "object" && typeof c.at === "number" && c.at > this.seen) {
      this.seen = c.at;
      if (c.cmd === "pause") this.pause();
      else if (c.cmd === "resume") this.resume();
      else if (c.cmd === "takeover") this.takeOver();
      else if (c.cmd === "handback") this.handBack();
    }
    const fresh = remoteSteers(c).filter((s) => !this.consumed.has(remoteSteerKey(s)));
    if (!fresh.length) return;
    for (const s of fresh) {
      this.consumed.add(remoteSteerKey(s));
      this.steer(steerOf(s));
    }
    try {
      await this.o.ackSteers?.(c!);
    } catch {
      // The record keeps them; `consumed` still stops a second delivery.
    }
  }

  whenResumed(signal?: AbortSignal): Promise<void> {
    if (!this.paused || signal?.aborted) return Promise.resolve();
    this.onPausedAt?.(true);
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
    const now = this.o.now ?? (() => Date.now());
    return (async () => {
      while (this.paused && !signal?.aborted) {
        if (this.o.deadline !== undefined && now() >= this.o.deadline) {
          this.timedOut = true;
          this.onStop();
          break;
        }
        await sleep(this.o.pollMs ?? 1500);
        await this.poll();
      }
      this.onPausedAt?.(false);
    })();
  }
}

/** An AbortSignal that fires when any of the given ones does (AbortSignal.any is not in every runtime we run in). */
export function anySignal(...signals: (AbortSignal | undefined)[]): { signal: AbortSignal; dispose: () => void } {
  const ctl = new AbortController();
  const offs: (() => void)[] = [];
  for (const s of signals) {
    if (!s) continue;
    if (s.aborted) {
      ctl.abort();
      break;
    }
    const on = () => ctl.abort();
    s.addEventListener("abort", on, { once: true });
    offs.push(() => s.removeEventListener("abort", on));
  }
  return { signal: ctl.signal, dispose: () => offs.forEach((f) => f()) };
}

// ---------------------------------------------------------------- slots

export const MIN_RUNS = 1;
export const MAX_RUNS = 8;
export const DEFAULT_RUNS = 3;

export function clampRuns(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(MIN_RUNS, Math.min(MAX_RUNS, Math.floor(n))) : DEFAULT_RUNS;
}

/**
 * How many runs may go at once. A run takes a slot before it starts and gives it back when it ends; the rest wait in order.
 * The limit can change while runs are going: a lower one lets the running ones finish and holds new ones back.
 */
export class RunSlots {
  private active = 0;
  private waiting: { grant: () => void; id: string }[] = [];
  private listeners = new Set<() => void>();

  constructor(private limitFn: () => number) {}

  get limit() {
    return clampRuns(this.limitFn());
  }
  get running() {
    return this.active;
  }
  get queued() {
    return this.waiting.length;
  }
  /** Position (1 = next) of a waiting request, or 0. */
  position(id: string): number {
    return this.waiting.findIndex((w) => w.id === id) + 1;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    for (const l of [...this.listeners]) l();
  }

  /** Resolves with a release function when a slot is free; resolves `undefined` if `signal` aborts first. */
  acquire(id: string, signal?: AbortSignal): Promise<(() => void) | undefined> {
    if (signal?.aborted) return Promise.resolve(undefined);
    if (this.active < this.limit && this.waiting.length === 0) return Promise.resolve(this.take());
    return new Promise((resolve) => {
      const entry = {
        id,
        grant: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve(this.take());
        },
      };
      const onAbort = () => {
        this.waiting = this.waiting.filter((w) => w !== entry);
        this.emit();
        resolve(undefined);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiting.push(entry);
      this.emit();
    });
  }

  private take(): () => void {
    this.active++;
    this.emit();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
      this.pump();
      this.emit();
    };
  }

  /** Call after the limit changed (a higher limit starts waiting runs). */
  pump() {
    while (this.waiting.length && this.active < this.limit) this.waiting.shift()!.grant();
  }
}
